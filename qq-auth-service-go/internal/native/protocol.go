// Package native 是 QQ 原生扫码（msfwifi SSO）的纯 Go 实现。
//
// 对齐的参考实现：肝王 backend/src/services/qqNativeProtocol.js、
// qqNativeSession.js、qqNativeScanProvider.js（profile: linux-53644）。
package native

import (
	"crypto/md5"
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
)

// ===== 编码原语 =====

func cat(parts ...[]byte) []byte {
	total := 0
	for _, part := range parts {
		total += len(part)
	}
	out := make([]byte, 0, total)
	for _, part := range parts {
		out = append(out, part...)
	}
	return out
}

func u8(n byte) []byte { return []byte{n} }

func u16(n uint16) []byte {
	b := make([]byte, 2)
	binary.BigEndian.PutUint16(b, n)
	return b
}

func u32(n uint32) []byte {
	b := make([]byte, 4)
	binary.BigEndian.PutUint32(b, n)
	return b
}

func u64(n uint64) []byte {
	b := make([]byte, 8)
	binary.BigEndian.PutUint64(b, n)
	return b
}

// len16 写入 u16 长度（inclusive 时含自身 2 字节）再跟内容。
func len16(value []byte, inclusive bool) []byte {
	n := len(value)
	if inclusive {
		n += 2
	}
	return cat(u16(uint16(n)), value)
}

// len32 写入 u32 长度（含自身 4 字节）再跟内容。
func len32(value []byte) []byte {
	return cat(u32(uint32(len(value)+4)), value)
}

func tlv(tag uint16, value []byte) []byte {
	return cat(u16(tag), len16(value, false))
}

func tlvs(values [][]byte) []byte {
	return cat(u16(uint16(len(values))), cat(values...))
}

// ===== 读取器 =====

// rd 是带粘性错误的读取器：解析路径只查一次 err，避免每行都写 if。
type rd struct {
	b   []byte
	off int
	err error
}

func newRd(b []byte) *rd { return &rd{b: b} }

func (r *rd) fail(msg string) {
	if r.err == nil {
		r.err = errors.New(msg)
	}
}

func (r *rd) take(n int) []byte {
	if r.err != nil {
		return nil
	}
	if n < 0 || n > len(r.b)-r.off {
		r.fail("QQ_FRAME_TRUNCATED")
		return nil
	}
	value := r.b[r.off : r.off+n]
	r.off += n
	return value
}

func (r *rd) U8() byte {
	v := r.take(1)
	if v == nil {
		return 0
	}
	return v[0]
}

func (r *rd) U16() uint16 {
	v := r.take(2)
	if v == nil {
		return 0
	}
	return binary.BigEndian.Uint16(v)
}

func (r *rd) U32() uint32 {
	v := r.take(4)
	if v == nil {
		return 0
	}
	return binary.BigEndian.Uint32(v)
}

func (r *rd) I32() int32 {
	v := r.take(4)
	if v == nil {
		return 0
	}
	return int32(binary.BigEndian.Uint32(v))
}

func (r *rd) U64() uint64 {
	v := r.take(8)
	if v == nil {
		return 0
	}
	return binary.BigEndian.Uint64(v)
}

func (r *rd) L16() []byte {
	return r.take(int(r.U16()))
}

func (r *rd) L32() []byte {
	n := r.U32()
	if r.err != nil {
		return nil
	}
	if n < 4 {
		r.fail("QQ_FRAME_TRUNCATED")
		return nil
	}
	return r.take(int(n - 4))
}

func (r *rd) Rest() []byte {
	return r.take(len(r.b) - r.off)
}

// TLVs 读 u16 数量后逐项读 tag + l16 value；重复 tag 以后者为准。
func (r *rd) TLVs() map[uint16][]byte {
	count := r.U16()
	if r.err != nil {
		return nil
	}
	if count > 256 {
		r.fail("QQ_TLV_LIMIT")
		return nil
	}
	out := make(map[uint16][]byte, count)
	for i := 0; i < int(count); i++ {
		tag := r.U16()
		out[tag] = r.L16()
		if r.err != nil {
			return nil
		}
	}
	return out
}

// ===== protobuf 最小实现 =====

func pbVarint(v uint64) []byte {
	var out []byte
	for {
		b := byte(v & 127)
		v >>= 7
		if v != 0 {
			b |= 128
		}
		out = append(out, b)
		if v == 0 {
			return out
		}
	}
}

func pbBytes(id uint64, value []byte) []byte {
	return cat(pbVarint(id*8+2), pbVarint(uint64(len(value))), value)
}

func pbInt(id uint64, value uint64) []byte {
	return cat(pbVarint(id*8), pbVarint(value))
}

type pbField struct {
	wire  int
	bytes []byte
	num   uint64
}

func pbFields(input []byte) (map[uint64][]pbField, error) {
	if len(input) > 1024*1024 {
		return nil, errors.New("QQ_PB_LIMIT")
	}
	out := make(map[uint64][]pbField)
	r := newRd(input)
	count := 0

	readVarint := func() uint64 {
		var n uint64
		for i := 0; i < 10; i++ {
			b := r.U8()
			if r.err != nil {
				return 0
			}
			if i == 9 && b > 1 {
				r.fail("QQ_PB_INTEGER")
				return 0
			}
			n |= uint64(b&127) << uint(i*7)
			if b < 128 {
				return n
			}
		}
		r.fail("QQ_PB_INTEGER")
		return 0
	}

	for r.off < len(r.b) {
		count++
		if count > 256 {
			return nil, errors.New("QQ_PB_LIMIT")
		}
		tag := readVarint()
		if r.err != nil {
			return nil, r.err
		}
		id := tag >> 3
		wire := int(tag & 7)
		if id == 0 || id > 0x1fffffff {
			return nil, errors.New("QQ_PB_TAG")
		}
		field := pbField{wire: wire}
		switch wire {
		case 0:
			field.num = readVarint()
		case 1:
			field.bytes = r.take(8)
		case 2:
			n := readVarint()
			if r.err != nil {
				return nil, r.err
			}
			field.bytes = r.take(int(n))
		case 5:
			field.bytes = r.take(4)
		default:
			return nil, errors.New("QQ_PB_WIRE")
		}
		if r.err != nil {
			return nil, r.err
		}
		out[id] = append(out[id], field)
	}
	return out, nil
}

func pbOneBytes(fields map[uint64][]pbField, id uint64) ([]byte, bool) {
	entries := fields[id]
	if len(entries) != 1 || entries[0].wire != 2 {
		return nil, false
	}
	return entries[0].bytes, true
}

func pbOneInt(fields map[uint64][]pbField, id uint64) (uint64, bool) {
	entries := fields[id]
	if len(entries) != 1 || entries[0].wire != 0 {
		return 0, false
	}
	return entries[0].num, true
}

// ===== TEA（QQ 16 轮 + 双块链式 + 随机填充）=====

func teaBlock(block []byte, key []byte, decrypt bool) []byte {
	a := binary.BigEndian.Uint32(block[0:4])
	b := binary.BigEndian.Uint32(block[4:8])
	var k [4]uint32
	for i := 0; i < 4; i++ {
		k[i] = binary.BigEndian.Uint32(key[i*4 : i*4+4])
	}
	const delta uint32 = 0x9e3779b9
	var sum uint32
	if decrypt {
		sum = 0xe3779b90
	}
	for i := 0; i < 16; i++ {
		if decrypt {
			b -= ((a << 4) + k[2]) ^ (a + sum) ^ ((a >> 5) + k[3])
			a -= ((b << 4) + k[0]) ^ (b + sum) ^ ((b >> 5) + k[1])
			sum -= delta
		} else {
			sum += delta
			a += ((b << 4) + k[0]) ^ (b + sum) ^ ((b >> 5) + k[1])
			b += ((a << 4) + k[2]) ^ (a + sum) ^ ((a >> 5) + k[3])
		}
	}
	return cat(u32(a), u32(b))
}

func xorBytes(a, b []byte) []byte {
	out := make([]byte, len(a))
	for i := range a {
		out[i] = a[i] ^ b[i]
	}
	return out
}

func teaEncrypt(data, key []byte) ([]byte, error) {
	if len(key) != 16 {
		return nil, errors.New("QQ_TEA_KEY")
	}
	padding := (8 - (len(data)+10)%8) % 8
	// 首字节低 3 位存 padding，后面跟 padding+2 个随机字节，再跟正文与 7 个 0
	head := make([]byte, padding+3)
	if _, err := rand.Read(head); err != nil {
		return nil, err
	}
	head[0] = (head[0] & 0xf8) | byte(padding)
	plain := cat(head, data, make([]byte, 7))
	if len(plain)%8 != 0 {
		return nil, errors.New("QQ_TEA_PADDING")
	}

	previousCipher := make([]byte, 8)
	previousMixed := make([]byte, 8)
	output := make([]byte, len(plain))
	for at := 0; at < len(plain); at += 8 {
		mixed := xorBytes(plain[at:at+8], previousCipher)
		encrypted := xorBytes(teaBlock(mixed, key, false), previousMixed)
		copy(output[at:], encrypted)
		previousMixed = mixed
		previousCipher = encrypted
	}
	return output, nil
}

func teaDecrypt(data, key []byte) ([]byte, error) {
	if len(key) != 16 || len(data) < 16 || len(data)%8 != 0 {
		return nil, errors.New("QQ_TEA_PACKET")
	}
	previousCipher := make([]byte, 8)
	previousMixed := make([]byte, 8)
	plain := make([]byte, len(data))
	for at := 0; at < len(data); at += 8 {
		cipher := data[at : at+8]
		mixed := teaBlock(xorBytes(cipher, previousMixed), key, true)
		copy(plain[at:], xorBytes(mixed, previousCipher))
		previousMixed = mixed
		previousCipher = cipher
	}
	start := int(plain[0]&7) + 3
	if start > len(plain)-7 || !allZero(plain[len(plain)-7:]) {
		return nil, errors.New("QQ_TEA_PADDING")
	}
	return plain[start : len(plain)-7], nil
}

func allZero(b []byte) bool {
	for _, v := range b {
		if v != 0 {
			return false
		}
	}
	return true
}

// ===== 小工具 =====

func md5Sum(data []byte) []byte {
	sum := md5.Sum(data)
	return sum[:]
}

func randomHex(byteLen int) string {
	buf := make([]byte, byteLen)
	if _, err := rand.Read(buf); err != nil {
		for i := range buf {
			buf[i] = 0
		}
	}
	return hex.EncodeToString(buf)
}

func hexUpper(b []byte) string { return fmt.Sprintf("%x", b) }

// bigFromHex 只用于常量解析，失败即 panic（常量写死在代码里）。
func bigFromHex(s string) *big.Int {
	v, ok := new(big.Int).SetString(s, 16)
	if !ok {
		panic("invalid hex constant")
	}
	return v
}
