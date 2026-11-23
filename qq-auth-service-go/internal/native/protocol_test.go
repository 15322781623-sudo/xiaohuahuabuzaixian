package native

import (
	"bytes"
	"encoding/hex"
	"testing"
	"time"
)

// 向量由参考实现（Node）现算，见 qqNativeProtocol.js / crypto.createECDH('secp192k1')。
const (
	nodePrivHex     = "0102030405060708090a0b0c0d0e0f101112131415161718"
	nodePubHex      = "024f66169b52c55aaef02abf5d5ab1be9228fb139fe7449b2f"
	nodeSharedMd5   = "381fd75ada8fd0e98546e164d9b32230"
	nodeTeaKeyHex   = "00112233445566778899aabbccddeeff"
	nodeTeaCipher   = "cbb3f9dd7a2cc5a6beb507e6d052c1fbec7686ee306bdd34863f98ddd23951f817d7035d8c693a84"
	nodeTeaPlainHex = "68656c6c6f2071712074656120e4b8ade69687e6b58be8af95"
)

func mustHex(t *testing.T, s string) []byte {
	t.Helper()
	b, err := hex.DecodeString(s)
	if err != nil {
		t.Fatalf("bad hex %q: %v", s, err)
	}
	return b
}

func TestEcdhMatchesNode(t *testing.T) {
	key := newEcdhFromPriv(mustHex(t, nodePrivHex))
	if got := hex.EncodeToString(key.publicKey()); got != nodePubHex {
		t.Fatalf("compressed pubkey mismatch\n got=%s\nwant=%s", got, nodePubHex)
	}
	secret, err := key.computeSecret(serverPubKey)
	if err != nil {
		t.Fatalf("computeSecret: %v", err)
	}
	if got := hex.EncodeToString(md5Sum(secret)); got != nodeSharedMd5 {
		t.Fatalf("shared key mismatch\n got=%s\nwant=%s", got, nodeSharedMd5)
	}
}

func TestTeaDecryptsNodeCipher(t *testing.T) {
	key := mustHex(t, nodeTeaKeyHex)
	cipherText := mustHex(t, nodeTeaCipher)
	want := mustHex(t, nodeTeaPlainHex)

	plain, err := teaDecrypt(cipherText, key)
	if err != nil {
		t.Fatalf("teaDecrypt: %v", err)
	}
	if !bytes.Equal(plain, want) {
		t.Fatalf("plaintext mismatch\n got=%x\nwant=%x", plain, want)
	}

	reencrypted, err := teaEncrypt(plain, key)
	if err != nil {
		t.Fatalf("teaEncrypt: %v", err)
	}
	back, err := teaDecrypt(reencrypted, key)
	if err != nil {
		t.Fatalf("teaDecrypt(roundtrip): %v", err)
	}
	if !bytes.Equal(back, want) {
		t.Fatalf("roundtrip mismatch\n got=%x\nwant=%x", back, want)
	}
}

// 由参考实现（Node，TEA 置为恒等 + 冻结时钟）现算的取码请求体与整包。
const (
	nodeQrBodyHex   = "00005f5e164f0000000000000000000000000700160043000000005f5e164f2007f19700112233445566778899aabbccddeeff000e636f6d2e74656e63656e742e71710005322e302e30000e636f6d2e74656e63656e742e7171001b001e000000000000000000000003000000040000004800000002000000020000001d000a0000007ffc00000000000033001000112233445566778899aabbccddeeff0035000400000013006600040000001300d100220a1c0a054c696e757812135261626269744b696e67205151206c6f67696e22023001"
	nodeQrPacketHex = "02015e1f4108120002000000000387000000001300003374000000000101ffeeddccbbaa9988776655443322110001020019024f66169b52c55aaef02abf5d5ab1be9228fb139fe7449b2f0001045f5e164f000000720000006553f1000201000031000000000000000000000000000000000000000000030000003200000000000000000000000000005f5e164f0000000000000000000000000700160043000000005f5e164f2007f19700112233445566778899aabbccddeeff000e636f6d2e74656e63656e742e71710005322e302e30000e636f6d2e74656e63656e742e7171001b001e000000000000000000000003000000040000004800000002000000020000001d000a0000007ffc00000000000033001000112233445566778899aabbccddeeff0035000400000013006600040000001300d100220a1c0a054c696e757812135261626269744b696e67205151206c6f67696e220230010303"
)

func testSession(t *testing.T) *session {
	t.Helper()
	s := &session{
		app:        profileLinux,
		name:       "RabbitKing QQ login",
		guid:       mustHex(t, "00112233445566778899aabbccddeeff"),
		randKey:    mustHex(t, "ffeeddccbbaa99887766554433221100"),
		sequence:   999,
		wtSequence: 1,
		connSeq:    "1700000000",
		d2Key:      make([]byte, 16),
		pending:    make(map[uint32]*waiter),
		plainTEA:   true,
		now:        func() time.Time { return time.Unix(1700000000, 0) },
	}
	s.ecdh = newEcdhFromPriv(mustHex(t, nodePrivHex))
	secret, err := s.ecdh.computeSecret(serverPubKey)
	if err != nil {
		t.Fatalf("computeSecret: %v", err)
	}
	s.shared = md5Sum(secret)
	return s
}

func TestQrBodyMatchesNode(t *testing.T) {
	s := testSession(t)
	if got := hex.EncodeToString(s.qrBody()); got != nodeQrBodyHex {
		t.Fatalf("qr body mismatch\n got=%s\nwant=%s", got, nodeQrBodyHex)
	}
}

func TestQrPacketMatchesNode(t *testing.T) {
	s := testSession(t)
	packet, err := s.buildCode2d(0x31, s.qrBody())
	if err != nil {
		t.Fatalf("buildCode2d: %v", err)
	}
	if got := hex.EncodeToString(packet); got != nodeQrPacketHex {
		t.Fatalf("qr packet mismatch\n got=%s\nwant=%s", got, nodeQrPacketHex)
	}
}

// 校验接收路径：头部解析（序号/返回码/命令/压缩标志）与 TEA 解密。
func TestParseSSORoundTrip(t *testing.T) {
	s := testSession(t)

	header := cat(
		u32(4242),
		u32(0), // retCode
		len32(nil),
		len32([]byte("wtlogin.trans_emp")),
		len32(nil),
		u32(0), // 不压缩
	)
	body := []byte("serverlist-body")
	inner := cat(len32(header), len32(body))
	cipher, err := teaEncrypt(inner, make([]byte, 16))
	if err != nil {
		t.Fatalf("teaEncrypt: %v", err)
	}

	frame := cat(
		u32(uint32(4+4+1+1+4+len(cipher))),
		u32(12),
		u8(2), // 未登录会话用零密钥
		u8(0),
		len32(nil),
		cipher,
	)

	result, err := s.parseSSO(frame)
	if err != nil {
		t.Fatalf("parseSSO: %v", err)
	}
	if result.sequence != 4242 || result.command != "wtlogin.trans_emp" || !bytes.Equal(result.body, body) {
		t.Fatalf("unexpected result: seq=%d cmd=%q body=%q", result.sequence, result.command, result.body)
	}
}

func TestPBFraming(t *testing.T) {
	body := cat(pbBytes(2, []byte("V1_PC")), pbBytes(4, pbBytes(1, []byte("1112173744"))), pbInt(6, 1))
	fields, err := pbFields(body)
	if err != nil {
		t.Fatalf("pbFields: %v", err)
	}
	if value, ok := pbOneBytes(fields, 2); !ok || string(value) != "V1_PC" {
		t.Fatalf("field 2 mismatch: %q", value)
	}
	inner, ok := pbOneBytes(fields, 4)
	if !ok {
		t.Fatal("field 4 missing")
	}
	innerFields, err := pbFields(inner)
	if err != nil {
		t.Fatalf("pbFields(inner): %v", err)
	}
	if value, ok := pbOneBytes(innerFields, 1); !ok || string(value) != "1112173744" {
		t.Fatalf("inner field mismatch: %q", value)
	}
	if value, ok := pbOneInt(fields, 6); !ok || value != 1 {
		t.Fatalf("varint field mismatch: %d", value)
	}
}
