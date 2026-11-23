package native

import (
	"crypto/rand"
	"errors"
	"math/big"
)

// secp192k1（也叫 P-192 Koblitz）。Go 标准库没有这条曲线，Node 的
// crypto.createECDH('secp192k1') 有，所以这里自己实现一份 ECDH（只做
// 标量乘 + 压缩点序列化 + X 坐标导出，够握手用）。
var (
	curveP  = bigFromHex("FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFEE37")
	curveN  = bigFromHex("FFFFFFFFFFFFFFFFFFFFFFFE26F2FC170F69466A74DEFD8D")
	curveGx = bigFromHex("DB4FF10EC057E9AE26B07D0280B7F4341DA5D1B1EAE06C7D")
	curveGy = bigFromHex("9B2F2F6D9C5628A7844163D015BE86344082AA88D95E2F9D")
	// secp192k1 的 b 是 3（不是 secp256k1 的 7）
	curveB = big.NewInt(3)
	// (p+1)/4，用于 p ≡ 3 (mod 4) 时开平方
	curveSqrtExp = new(big.Int).Rsh(new(big.Int).Add(curveP, big.NewInt(1)), 2)
)

type ecPoint struct {
	x, y *big.Int
	inf  bool
}

func infPoint() ecPoint { return ecPoint{inf: true} }

func basePoint() ecPoint {
	return ecPoint{x: new(big.Int).Set(curveGx), y: new(big.Int).Set(curveGy)}
}

func modP(v *big.Int) *big.Int {
	out := new(big.Int).Mod(v, curveP)
	if out.Sign() < 0 {
		out.Add(out, curveP)
	}
	return out
}

func pointAdd(a, b ecPoint) ecPoint {
	if a.inf {
		return b
	}
	if b.inf {
		return a
	}
	if a.x.Cmp(b.x) == 0 {
		// y1 + y2 ≡ 0 (mod p) → 无穷远点
		sum := modP(new(big.Int).Add(a.y, b.y))
		if sum.Sign() == 0 {
			return infPoint()
		}
		return pointDouble(a)
	}

	num := new(big.Int).Sub(b.y, a.y)
	den := modP(new(big.Int).Sub(b.x, a.x))
	den.ModInverse(den, curveP)
	lambda := modP(num.Mul(num, den))

	x3 := modP(new(big.Int).Sub(new(big.Int).Sub(new(big.Int).Mul(lambda, lambda), a.x), b.x))
	y3 := modP(new(big.Int).Sub(new(big.Int).Mul(lambda, new(big.Int).Sub(a.x, x3)), a.y))
	return ecPoint{x: x3, y: y3}
}

func pointDouble(a ecPoint) ecPoint {
	if a.inf || a.y.Sign() == 0 {
		return infPoint()
	}
	num := new(big.Int).Mul(a.x, a.x)
	num.Mul(num, big.NewInt(3)) // a = 0
	den := modP(new(big.Int).Lsh(a.y, 1))
	den.ModInverse(den, curveP)
	lambda := modP(num.Mul(num, den))

	x3 := modP(new(big.Int).Sub(new(big.Int).Mul(lambda, lambda), new(big.Int).Lsh(a.x, 1)))
	y3 := modP(new(big.Int).Sub(new(big.Int).Mul(lambda, new(big.Int).Sub(a.x, x3)), a.y))
	return ecPoint{x: x3, y: y3}
}

func scalarMult(k *big.Int, point ecPoint) ecPoint {
	result := infPoint()
	addend := point
	for i := 0; i < k.BitLen(); i++ {
		if k.Bit(i) == 1 {
			result = pointAdd(result, addend)
		}
		addend = pointDouble(addend)
	}
	return result
}

func (p ecPoint) compressed() []byte {
	out := make([]byte, 25)
	out[0] = 0x02
	if p.y.Bit(0) == 1 {
		out[0] = 0x03
	}
	p.x.FillBytes(out[1:])
	return out
}

// parsePoint 同时接受 0x04 非压缩（49 字节）和 0x02/0x03 压缩（25 字节）。
func parsePoint(raw []byte) (ecPoint, error) {
	switch {
	case len(raw) == 49 && raw[0] == 0x04:
		x := new(big.Int).SetBytes(raw[1:25])
		y := new(big.Int).SetBytes(raw[25:49])
		if !onCurve(x, y) {
			return ecPoint{}, errors.New("QQ_ECDH_POINT")
		}
		return ecPoint{x: x, y: y}, nil
	case len(raw) == 25 && (raw[0] == 0x02 || raw[0] == 0x03):
		x := new(big.Int).SetBytes(raw[1:])
		if x.Cmp(curveP) >= 0 {
			return ecPoint{}, errors.New("QQ_ECDH_POINT")
		}
		rhs := modP(new(big.Int).Add(new(big.Int).Exp(x, big.NewInt(3), curveP), curveB))
		y := new(big.Int).Exp(rhs, curveSqrtExp, curveP)
		if !onCurve(x, y) {
			return ecPoint{}, errors.New("QQ_ECDH_POINT")
		}
		wantOdd := raw[0] == 0x03
		if (y.Bit(0) == 1) != wantOdd {
			y.Sub(curveP, y)
		}
		return ecPoint{x: x, y: y}, nil
	default:
		return ecPoint{}, errors.New("QQ_ECDH_POINT")
	}
}

func onCurve(x, y *big.Int) bool {
	if x.Sign() < 0 || x.Cmp(curveP) >= 0 || y.Sign() < 0 || y.Cmp(curveP) >= 0 {
		return false
	}
	lhs := modP(new(big.Int).Mul(y, y))
	rhs := modP(new(big.Int).Add(new(big.Int).Exp(x, big.NewInt(3), curveP), curveB))
	return lhs.Cmp(rhs) == 0
}

type ecdhKey struct {
	priv *big.Int
	pub  ecPoint
}

func newEcdh() (*ecdhKey, error) {
	priv, err := rand.Int(rand.Reader, curveN)
	if err != nil {
		return nil, err
	}
	if priv.Sign() == 0 {
		priv.SetInt64(1)
	}
	return &ecdhKey{priv: priv, pub: scalarMult(priv, basePoint())}, nil
}

func newEcdhFromPriv(privBytes []byte) *ecdhKey {
	priv := new(big.Int).SetBytes(privBytes)
	priv.Mod(priv, curveN)
	if priv.Sign() == 0 {
		priv.SetInt64(1)
	}
	return &ecdhKey{priv: priv, pub: scalarMult(priv, basePoint())}
}

// publicKey 返回压缩点（25 字节，与 Node 的 getPublicKey(null,'compressed') 一致）。
func (k *ecdhKey) publicKey() []byte { return k.pub.compressed() }

// computeSecret 返回共享点的 X 坐标（24 字节大端，与 Node 的 computeSecret 一致）。
func (k *ecdhKey) computeSecret(peer []byte) ([]byte, error) {
	point, err := parsePoint(peer)
	if err != nil {
		return nil, err
	}
	shared := scalarMult(k.priv, point)
	if shared.inf {
		return nil, errors.New("QQ_ECDH_INFINITY")
	}
	out := make([]byte, 24)
	shared.x.FillBytes(out)
	return out, nil
}
