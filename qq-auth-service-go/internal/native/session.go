package native

import (
	"bytes"
	"compress/zlib"
	"context"
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"strconv"
	"sync"
	"time"
)

// 服务端固定的 ECDH 公钥（QQ 客户端里写死的那一对）。
var serverPubKey, _ = hex.DecodeString("04928d8850673088b343264e0c6bacb8496d697799f37211deb25bb73906cb089fea9639b4e0260498b51a992d50813da8")

type security struct {
	Sign  []byte
	Token []byte
	Extra []byte
}

// appProfile 与参考实现 APP_PROFILES['linux-53644'] 逐字一致。
type appProfile struct {
	OS            string
	AppID         uint32
	SubAppID      uint32
	Version       string
	ClientVersion uint32
	SSOVersion    uint32
	MiscBitMap    uint32
	MainSigMap    uint32
}

var profileLinux = appProfile{
	OS:            "Linux",
	AppID:         1600001615,
	SubAppID:      537391511,
	Version:       "3.2.34-53644",
	ClientVersion: 13172,
	SSOVersion:    19,
	MiscBitMap:    32764,
	MainSigMap:    169742560,
}

const (
	ssoHost       = "msfwifi.3g.qq.com:8080"
	connectTime   = 12 * time.Second
	requestTime   = 12 * time.Second
	maxFrameBytes = 1024 * 1024
)

type ssoResult struct {
	sequence uint32
	retCode  int32
	extra    []byte
	command  string
	body     []byte
}

type waiter struct {
	command string
	ch      chan ssoResult
}

type session struct {
	app     appProfile
	signer  func(command string, body []byte, sequence uint32) (*security, error)
	name    string
	guid    []byte
	randKey []byte
	ecdh    *ecdhKey
	shared  []byte

	uin        uint64
	sequence   uint32
	wtSequence uint16
	connSeq    string
	a2, d2     []byte
	d2Key      []byte
	tgtgtKey   []byte
	a1         []byte
	noPicSig   []byte
	qrSig      []byte
	uid        string

	conn     net.Conn
	writeMu  sync.Mutex
	pendMu   sync.Mutex
	pending  map[uint32]*waiter
	closed   bool
	closeErr error

	// now 便于测试注入固定时钟（取码请求体里带秒级时间戳）
	now func() time.Time
	// plainTEA 仅测试用：跳过 TEA，便于与参考实现逐字节对拍
	plainTEA bool
}

func newSession(sign func(string, []byte, uint32) (*security, error)) (*session, error) {
	guid := make([]byte, 16)
	key := make([]byte, 16)
	if _, err := rand.Read(guid); err != nil {
		return nil, err
	}
	if _, err := rand.Read(key); err != nil {
		return nil, err
	}
	ecdh, err := newEcdh()
	if err != nil {
		return nil, err
	}
	secret, err := ecdh.computeSecret(serverPubKey)
	if err != nil {
		return nil, err
	}
	seed, err := randUint32(1000, 1000000)
	if err != nil {
		return nil, err
	}
	return &session{
		app:        profileLinux,
		signer:     sign,
		name:       "RabbitKing QQ login",
		guid:       guid,
		randKey:    key,
		ecdh:       ecdh,
		shared:     md5Sum(secret),
		sequence:   seed,
		wtSequence: 1,
		connSeq:    strconv.FormatInt(time.Now().Unix(), 10),
		d2Key:      make([]byte, 16),
		pending:    make(map[uint32]*waiter),
		now:        time.Now,
	}, nil
}

func randUint32(min, max uint32) (uint32, error) {
	buf := make([]byte, 4)
	if _, err := rand.Read(buf); err != nil {
		return 0, err
	}
	n := binary.BigEndian.Uint32(buf)
	return min + n%(max-min), nil
}

func (s *session) connect(ctx context.Context) error {
	dialer := &net.Dialer{Timeout: connectTime}
	conn, err := dialer.DialContext(ctx, "tcp", ssoHost)
	if err != nil {
		return errors.New("QQ_NATIVE_CONNECT_FAILED")
	}
	s.conn = conn
	go s.readLoop()
	return nil
}

func (s *session) readLoop() {
	var buf []byte
	chunk := make([]byte, 32*1024)
	for {
		n, err := s.conn.Read(chunk)
		if n > 0 {
			buf = append(buf, chunk[:n]...)
			if len(buf) > 2*maxFrameBytes {
				s.failAll(errors.New("QQ_NATIVE_FRAME_TOO_LARGE"))
				return
			}
			for len(buf) >= 4 {
				size := int(binary.BigEndian.Uint32(buf[:4]))
				if size < 4 || size > maxFrameBytes {
					s.failAll(errors.New("QQ_NATIVE_INVALID_FRAME_SIZE"))
					return
				}
				if len(buf) < size {
					break
				}
				frame := append([]byte(nil), buf[:size]...)
				buf = buf[size:]
				s.dispatch(frame)
			}
		}
		if err != nil {
			if errors.Is(err, io.EOF) {
				s.failAll(errors.New("QQ_NATIVE_CONNECTION_ENDED"))
			} else {
				s.failAll(errors.New("QQ_NATIVE_NETWORK_FAILED"))
			}
			return
		}
	}
}

func (s *session) dispatch(frame []byte) {
	result, err := s.parseSSO(frame)
	if err != nil {
		s.failAll(errors.New("QQ_NATIVE_SSO_RESPONSE_PARSE_FAILED"))
		return
	}
	s.pendMu.Lock()
	w, ok := s.pending[result.sequence]
	if ok {
		delete(s.pending, result.sequence)
	}
	s.pendMu.Unlock()
	if !ok {
		return
	}
	if result.command != w.command && result.retCode == 0 {
		result.retCode = -1
	}
	w.ch <- result
}

func (s *session) failAll(err error) {
	s.pendMu.Lock()
	pending := s.pending
	s.pending = make(map[uint32]*waiter)
	s.closed = true
	s.closeErr = err
	s.pendMu.Unlock()
	if s.conn != nil {
		_ = s.conn.Close()
	}
	for _, w := range pending {
		select {
		case w.ch <- ssoResult{retCode: -1}:
		default:
		}
	}
}

func (s *session) close() {
	s.pendMu.Lock()
	already := s.closed
	s.closed = true
	s.pendMu.Unlock()
	if s.conn != nil {
		_ = s.conn.Close()
	}
	if !already {
		s.failAll(errors.New("QQ_NATIVE_SESSION_CLOSED"))
	}
}

func (s *session) isClosed() bool {
	s.pendMu.Lock()
	defer s.pendMu.Unlock()
	return s.closed
}

// ===== SSO 组包 / 解包 =====

func (s *session) buildSSO(command string, body []byte, sequence uint32, authenticated bool, sec *security) ([]byte, error) {
	trace := fmt.Sprintf("01-%s-%s-01", randomHex(16), randomHex(8))

	reserved := cat(
		pbBytes(12, []byte(hex.EncodeToString(s.guid))),
		pbBytes(13, []byte{0}),
		pbBytes(15, []byte(trace)),
	)
	if s.uid != "" {
		reserved = cat(reserved, pbBytes(16, []byte(s.uid)))
	}
	reserved = cat(reserved,
		pbBytes(23, cat(pbBytes(1, []byte("client_conn_seq")), pbBytes(2, []byte(s.connSeq)))),
	)
	if sec != nil {
		reserved = cat(reserved, pbBytes(24, cat(
			pbBytes(1, sec.Sign), pbBytes(2, sec.Token), pbBytes(3, sec.Extra),
		)))
	}
	reserved = cat(reserved, pbInt(26, 101))

	fixed, _ := hex.DecodeString("020000000000000000000000")
	head := cat(
		u32(sequence),
		u32(s.app.SubAppID),
		u32(2052),
		fixed,
		len32(authBytes(authenticated, s.a2)),
		len32([]byte(command)),
		len32(nil),
		len32([]byte(hex.EncodeToString(s.guid))),
		len32(nil),
		len16(nil, true),
		len32(reserved),
	)

	key := s.d2Key
	if !authenticated {
		key = make([]byte, 16)
	}
	cipher, err := teaEncrypt(cat(len32(head), len32(body)), key)
	if err != nil {
		return nil, err
	}

	uinStr := ""
	if s.uin != 0 {
		uinStr = strconv.FormatUint(s.uin, 10)
	}
	inner := cat(
		u32(12),
		u8(boolByte(authenticated)),
		len32(authBytes(authenticated, s.d2)),
		u8(0),
		len32([]byte(uinStr)),
		cipher,
	)
	return len32(inner), nil
}

func authBytes(ok bool, value []byte) []byte {
	if ok {
		return value
	}
	return nil
}

func boolByte(v bool) byte {
	if v {
		return 1
	}
	return 2
}

func (s *session) parseSSO(frame []byte) (ssoResult, error) {
	r := newRd(frame)
	if r.U32() != uint32(len(frame)) {
		return ssoResult{}, errors.New("QQ_NATIVE_LENGTH")
	}
	if r.U32() != 12 {
		return ssoResult{}, errors.New("QQ_NATIVE_SSO_PROTOCOL")
	}
	enc := r.U8()
	r.U8()
	r.L32()
	rest := r.take(len(frame) - r.off)
	if r.err != nil {
		return ssoResult{}, r.err
	}

	var data []byte
	var err error
	switch enc {
	case 2:
		data, err = teaDecrypt(rest, make([]byte, 16))
	case 1:
		data, err = teaDecrypt(rest, s.d2Key)
	case 0:
		data = rest
	default:
		err = errors.New("QQ_NATIVE_ENCRYPTION")
	}
	if err != nil {
		return ssoResult{}, err
	}

	sr := newRd(data)
	header := newRd(sr.L32())
	sequence := header.U32()
	retCode := header.I32()
	extra := header.L32()
	if header.err != nil || sr.err != nil {
		return ssoResult{}, errors.New("QQ_NATIVE_SSO_RESPONSE_PARSE_FAILED")
	}
	if retCode != 0 {
		return ssoResult{sequence: sequence, retCode: retCode, extra: extra}, nil
	}
	command := string(header.L32())
	header.L32()
	flag := header.U32()
	body := sr.L32()
	if header.err != nil || sr.err != nil {
		return ssoResult{}, errors.New("QQ_NATIVE_SSO_RESPONSE_PARSE_FAILED")
	}
	switch flag {
	case 0, 4:
	case 1:
		inflated, err := inflate(body)
		if err != nil {
			return ssoResult{}, err
		}
		body = inflated
	default:
		return ssoResult{}, errors.New("QQ_NATIVE_COMPRESSION")
	}
	return ssoResult{sequence: sequence, retCode: retCode, extra: extra, command: command, body: body}, nil
}

func inflate(data []byte) ([]byte, error) {
	zr, err := zlib.NewReader(bytes.NewReader(data))
	if err != nil {
		return nil, errors.New("QQ_NATIVE_COMPRESSION")
	}
	defer zr.Close()
	out, err := io.ReadAll(io.LimitReader(zr, maxFrameBytes))
	if err != nil {
		return nil, errors.New("QQ_NATIVE_COMPRESSION")
	}
	return out, nil
}

func (s *session) send(command string, body []byte, authenticated bool) ([]byte, error) {
	if s.conn == nil || s.isClosed() {
		return nil, errors.New("QQ_NATIVE_NOT_CONNECTED")
	}
	s.sequence++
	sequence := s.sequence

	needsSign := command == "wtlogin.trans_emp" || command == "wtlogin.login"
	var sec *security
	if needsSign {
		if s.signer == nil {
			return nil, errors.New("QQ_NATIVE_SIGNER_REQUIRED")
		}
		signed, err := s.signer(command, body, sequence)
		if err != nil {
			return nil, err
		}
		if len(signed.Sign) != 48 || len(signed.Token) != 0 || len(signed.Extra) != 35 {
			return nil, errors.New("QQ_NATIVE_SIGN_INVALID")
		}
		sec = signed
	}

	packet, err := s.buildSSO(command, body, sequence, authenticated, sec)
	if err != nil {
		return nil, err
	}

	w := &waiter{command: command, ch: make(chan ssoResult, 1)}
	s.pendMu.Lock()
	if s.closed {
		s.pendMu.Unlock()
		return nil, errors.New("QQ_NATIVE_CLOSED")
	}
	s.pending[sequence] = w
	s.pendMu.Unlock()

	s.writeMu.Lock()
	_, writeErr := s.conn.Write(packet)
	s.writeMu.Unlock()
	if writeErr != nil {
		s.pendMu.Lock()
		delete(s.pending, sequence)
		s.pendMu.Unlock()
		return nil, errors.New("QQ_NATIVE_NETWORK_FAILED")
	}

	select {
	case result := <-w.ch:
		if result.retCode != 0 {
			e := fmt.Errorf("QQ_NATIVE_SSO_REJECTED (business code=%d)", result.retCode)
			return nil, e
		}
		return result.body, nil
	case <-time.After(requestTime):
		s.pendMu.Lock()
		delete(s.pending, sequence)
		s.pendMu.Unlock()
		return nil, errors.New("QQ_NATIVE_SSO_TIMEOUT")
	}
}

// ===== WTLogin 封装 =====

func (s *session) buildWT(command uint16, plain []byte) ([]byte, error) {
	s.wtSequence++
	var cipher []byte
	if s.plainTEA {
		cipher = append([]byte(nil), plain...)
	} else {
		encrypted, err := teaEncrypt(plain, s.shared)
		if err != nil {
			return nil, err
		}
		cipher = encrypted
	}
	rest := cat(
		u16(8001), u16(command), u16(s.wtSequence), u32(uint32(s.uin)),
		u8(3), u8(0x87), u8(0),
		u32(s.app.SSOVersion), u32(s.app.ClientVersion), u32(0),
		[]byte{1, 1},
		s.randKey,
		u16(0x102),
		len16(s.ecdh.publicKey(), false),
		cipher,
		u8(3),
	)
	return cat(u8(2), u16(uint16(len(rest)+3)), rest), nil
}

func (s *session) parseWT(body []byte, expected uint16) ([]byte, error) {
	r := newRd(body)
	r.U8()
	r.U16()
	if r.U16() != expected {
		return nil, errors.New("QQ_NATIVE_WT_COMMAND_MISMATCH")
	}
	r.U16()
	r.U32()
	r.U8()
	enc := r.U8()
	state := r.U8()
	cipher := r.Rest()
	if r.err != nil || len(cipher) < 1 {
		return nil, errors.New("QQ_NATIVE_WT_TRUNCATED")
	}
	cipher = cipher[:len(cipher)-1]

	key := s.shared
	switch enc {
	case 4:
		outerPlain, err := teaDecrypt(cipher, key)
		if err != nil {
			return nil, err
		}
		outer := newRd(outerPlain)
		peer := outer.L16()
		if outer.err != nil {
			return nil, errors.New("QQ_NATIVE_WT_ENCRYPTION")
		}
		secret, err := s.ecdh.computeSecret(peer)
		if err != nil {
			return nil, err
		}
		key = md5Sum(secret)
		cipher = outer.Rest()
	case 0:
		if state == 180 {
			key = s.randKey
		}
	default:
		return nil, errors.New("QQ_NATIVE_WT_ENCRYPTION")
	}
	return teaDecrypt(cipher, key)
}

func (s *session) buildCode2d(command uint16, body []byte) ([]byte, error) {
	block := cat(
		u16(command),
		make([]byte, 21),
		u8(3),
		u16(0),
		u16(50),
		u32(0),
		u64(s.uin),
		body,
		u8(3),
	)
	timed := cat(u32(uint32(s.now().Unix())), u8(2), u16(uint16(len(block)+3)), block)
	payload := cat(u8(0), u16(uint16(len(timed))), u32(s.app.AppID), u32(0x72), u16(0), u8(0), timed)
	return s.buildWT(0x812, payload)
}

func (s *session) parseCode2d(body []byte, command uint16) (*rd, error) {
	plain, err := s.parseWT(body, 0x812)
	if err != nil {
		return nil, err
	}
	if len(plain) < 5 || plain[1] != 0 {
		return nil, errors.New("QQ_NATIVE_CODE2D_ENCRYPTION")
	}
	end := 5 + int(binary.BigEndian.Uint16(plain[2:4]))
	if end > len(plain) {
		return nil, errors.New("QQ_NATIVE_CODE2D_TRUNCATED")
	}
	r := newRd(plain[5:end])
	r.U8()
	if r.U16() != command {
		return nil, errors.New("QQ_NATIVE_QR_COMMAND_MISMATCH")
	}
	r.take(21)
	r.U8()
	r.U16()
	r.U16()
	r.U32()
	r.take(8)
	if r.err != nil {
		return nil, r.err
	}
	return r, nil
}

// ===== 业务步骤 =====

// qrBody 是 createQr 的 TLV 业务体（与参考实现逐字节对齐，便于对拍）。
func (s *session) qrBody() []byte {
	tags := [][]byte{
		tlv(0x16, cat(u32(0), u32(s.app.AppID), u32(s.app.SubAppID), s.guid,
			len16([]byte("com.tencent.qq"), false), len16([]byte("2.0.0"), false), len16([]byte("com.tencent.qq"), false))),
		tlv(0x1b, cat(u32(0), u32(0), u32(3), u32(4), u32(72), u32(2), u32(2), u16(0))),
		tlv(0x1d, cat(u8(0), u32(s.app.MiscBitMap), u32(0), u8(0))),
		tlv(0x33, s.guid),
		tlv(0x35, u32(s.app.SSOVersion)),
		tlv(0x66, u32(s.app.SSOVersion)),
		tlv(0xd1, cat(pbBytes(1, cat(pbBytes(1, []byte(s.app.OS)), pbBytes(2, []byte(s.name)))), pbBytes(4, pbInt(6, 1)))),
	}
	return cat(u16(0), u32(s.app.AppID), u64(0), u8(0), u16(0), tlvs(tags))
}

func (s *session) createQR() ([]byte, error) {
	body := s.qrBody()

	packet, err := s.buildCode2d(0x31, body)
	if err != nil {
		return nil, err
	}
	reply, err := s.send("wtlogin.trans_emp", packet, false)
	if err != nil {
		return nil, err
	}
	r, err := s.parseCode2d(reply, 0x31)
	if err != nil {
		return nil, err
	}
	r.U16()
	r.U32()
	if status := r.U8(); status != 0 {
		return nil, fmt.Errorf("QQ_NATIVE_QR_CREATE_REJECTED (business code=%d)", status)
	}
	s.qrSig = append([]byte(nil), r.L16()...)
	qrTags := r.TLVs()
	if r.err != nil {
		return nil, r.err
	}
	png := qrTags[0x17]
	if len(png) < 8 || !bytes.Equal(png[:8], []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}) ||
		len(png) > 384*1024 || len(s.qrSig) == 0 || len(s.qrSig) > 512 {
		return nil, errors.New("QQ_NATIVE_MISSING_QR")
	}
	return png, nil
}

func (s *session) pollQR() (byte, error) {
	body := cat(u16(0), u32(s.app.AppID), len16(s.qrSig, false), u64(0), u8(0), u16(0), u16(0))

	packet, err := s.buildCode2d(0x12, body)
	if err != nil {
		return 0, err
	}
	reply, err := s.send("wtlogin.trans_emp", packet, false)
	if err != nil {
		return 0, err
	}
	r, err := s.parseCode2d(reply, 0x12)
	if err != nil {
		return 0, err
	}
	r.U16()
	r.U32()
	state := r.U8()
	if state != 0 {
		return state, nil
	}
	s.uin = r.U64()
	r.U32()
	tags := r.TLVs()
	if r.err != nil {
		return 0, r.err
	}
	s.tgtgtKey = append([]byte(nil), tags[0x1e]...)
	s.noPicSig = append([]byte(nil), tags[0x19]...)
	s.a1 = append([]byte(nil), tags[0x18]...)
	if len(s.tgtgtKey) != 16 || len(s.a1) == 0 || len(s.noPicSig) == 0 || s.uin == 0 {
		return 0, errors.New("QQ_NATIVE_MISSING_QR_LOGIN_TICKET")
	}
	return state, nil
}

func (s *session) login() error {
	nestedTags := tlvs([][]byte{
		tlv(0x16e, []byte(s.name)),
		tlv(0x147, cat(u32(s.app.AppID), len16([]byte("2.0.0"), false), len16([]byte("com.tencent.qq"), false))),
		tlv(0x128, cat(u16(0), make([]byte, 3), u32(0), len16([]byte(s.app.OS), false), len16(s.guid, false), u16(0))),
		tlv(0x124, make([]byte, 12)),
	})
	nested, err := teaEncrypt(nestedTags, s.tgtgtKey)
	if err != nil {
		return err
	}

	tags := [][]byte{
		tlv(0x106, s.a1),
		tlv(0x144, nested),
		tlv(0x116, cat(u8(0), u32(s.app.MiscBitMap), u32(0), u8(0))),
		tlv(0x142, cat(u16(0), len16([]byte("com.tencent.qq"), false))),
		tlv(0x145, s.guid),
		tlv(0x18, cat(u16(0), u32(5), u32(0), u32(8001), u32(uint32(s.uin)), u16(0), u16(0))),
		tlv(0x141, cat(u16(0), len16([]byte("Unknown"), false), u32(0))),
		tlv(0x177, cat(u8(1), u32(0), len16([]byte("nt.wtlogin.0.0.1"), false))),
		tlv(0x191, u8(0)),
		tlv(0x100, cat(u16(0), u32(5), u32(s.app.AppID), u32(s.app.SubAppID), u32(s.app.ClientVersion), u32(s.app.MainSigMap))),
		tlv(0x107, cat(u16(1), u8(13), u16(0), u8(1))),
		tlv(0x318, nil),
		tlv(0x16a, s.noPicSig),
		tlv(0x166, u8(5)),
		tlv(0x521, cat(u32(19), len16([]byte("basicim"), false))),
	}

	plain, err := s.buildWT(0x810, cat(u16(9), tlvs(tags)))
	if err != nil {
		return err
	}
	body, err := s.send("wtlogin.login", plain, false)
	if err != nil {
		return err
	}
	decoded, err := s.parseWT(body, 0x810)
	if err != nil {
		return err
	}

	r := newRd(decoded)
	r.U16()
	state := r.U8()
	loginTags := r.TLVs()
	if r.err != nil {
		return r.err
	}
	ticket, ok := loginTags[0x119]
	if state != 0 || !ok {
		detail := string(loginTags[0x146])
		return fmt.Errorf("QQ_NATIVE_QQ_LOGIN_REJECTED (business code=%d, detail=%q)", state, truncate(detail, 80))
	}

	plainTickets, err := teaDecrypt(ticket, s.tgtgtKey)
	if err != nil {
		return err
	}
	tickets := newRd(plainTickets).TLVs()
	if len(tickets) == 0 {
		return errors.New("QQ_NATIVE_MISSING_QQ_SESSION_TICKETS")
	}
	s.a2 = append([]byte(nil), tickets[0x10a]...)
	s.d2 = append([]byte(nil), tickets[0x143]...)
	s.d2Key = append([]byte(nil), tickets[0x305]...)
	if len(s.a2) == 0 || len(s.d2) == 0 || len(s.d2Key) != 16 {
		return errors.New("QQ_NATIVE_MISSING_QQ_SESSION_TICKETS")
	}

	if tag543, ok := tickets[0x543]; ok {
		if layer1, err := pbFields(tag543); err == nil {
			if l1, ok := pbOneBytes(layer1, 9); ok {
				if layer2, err := pbFields(l1); err == nil {
					if l2, ok := pbOneBytes(layer2, 11); ok {
						if layer3, err := pbFields(l2); err == nil {
							if uid, ok := pbOneBytes(layer3, 1); ok {
								s.uid = string(uid)
							}
						}
					}
				}
			}
		}
	}
	return nil
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
