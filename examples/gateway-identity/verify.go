// Standard library only (Go 1.25+).
package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"math/big"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

var (
	issuer = env("KEYWAY_ISSUER", "https://keyway.example.com")
	// Your route's own host. Configure it; never take it from the request.
	audience = env("APP_HOST", "example.apps.example.com")
	jwks     = &keySet{url: env("KEYWAY_JWKS_URL", issuer+"/.well-known/keyway-gateway-keys.json")}
)

type Identity struct {
	Issuer            string   `json:"iss"`
	Audience          string   `json:"aud"`
	Subject           string   `json:"sub,omitempty"` // empty for service tokens
	PreferredUsername string   `json:"preferred_username,omitempty"`
	Email             string   `json:"email,omitempty"`
	Name              string   `json:"name,omitempty"`
	Roles             []string `json:"roles,omitempty"`
	Picture           string   `json:"picture,omitempty"`
	TokenID           string   `json:"token_id,omitempty"`
	TokenKind         string   `json:"token_kind,omitempty"`
	IssuedAt          int64    `json:"iat"`
	Expires           int64    `json:"exp"`
	ID                string   `json:"jti"`
}

// KeywayIdentity returns the verified claims. Read no X-Auth-Request-* header before this.
func KeywayIdentity(r *http.Request) (*Identity, error) {
	parts := strings.Split(r.Header.Get("X-Keyway-Identity"), ".")
	if len(parts) != 3 {
		return nil, errors.New("missing or malformed")
	}
	var header struct{ Alg, Kid string }
	if err := decodeSegment(parts[0], &header); err != nil || header.Alg != "ES256" {
		return nil, errors.New("unsupported header")
	}
	key, err := jwks.key(header.Kid)
	if err != nil {
		return nil, err
	}
	signature, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || len(signature) != 64 {
		return nil, errors.New("bad signature")
	}
	digest := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	rs, ss := new(big.Int).SetBytes(signature[:32]), new(big.Int).SetBytes(signature[32:])
	if !ecdsa.Verify(key, digest[:], rs, ss) {
		return nil, errors.New("bad signature")
	}
	var claims Identity
	if err := decodeSegment(parts[1], &claims); err != nil {
		return nil, err
	}
	now, skew := time.Now().Unix(), int64(5)
	switch {
	case claims.Issuer != issuer:
		return nil, errors.New("wrong issuer")
	case claims.Audience != audience:
		return nil, errors.New("wrong audience")
	case claims.Expires+skew < now:
		return nil, errors.New("expired")
	case claims.IssuedAt-skew > now:
		return nil, errors.New("issued in the future")
	}
	return &claims, nil
}

// keySet caches the published keys and refetches on an unknown kid (at most every 10 s).
type keySet struct {
	url     string
	mu      sync.Mutex
	keys    map[string]*ecdsa.PublicKey
	fetched time.Time
}

func (s *keySet) key(kid string) (*ecdsa.PublicKey, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if key, ok := s.keys[kid]; ok && time.Since(s.fetched) < 5*time.Minute {
		return key, nil
	}
	if time.Since(s.fetched) > 10*time.Second {
		if err := s.refresh(); err != nil && s.keys == nil {
			return nil, err
		}
	}
	if key, ok := s.keys[kid]; ok {
		return key, nil
	}
	return nil, errors.New("unknown key")
}

func (s *keySet) refresh() error {
	s.fetched = time.Now()
	client := http.Client{Timeout: 5 * time.Second}
	response, err := client.Get(s.url)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	var set struct {
		Keys []struct{ Kty, Crv, Kid, X, Y string }
	}
	if err := json.NewDecoder(response.Body).Decode(&set); err != nil {
		return err
	}
	keys := map[string]*ecdsa.PublicKey{}
	for _, jwk := range set.Keys {
		x, errX := base64.RawURLEncoding.DecodeString(jwk.X)
		y, errY := base64.RawURLEncoding.DecodeString(jwk.Y)
		if jwk.Kty != "EC" || jwk.Crv != "P-256" || errX != nil || errY != nil || len(x) != 32 || len(y) != 32 {
			continue
		}
		key, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), append(append([]byte{4}, x...), y...))
		if err == nil {
			keys[jwk.Kid] = key
		}
	}
	s.keys = keys
	return nil
}

func decodeSegment(segment string, into any) error {
	raw, err := base64.RawURLEncoding.DecodeString(segment)
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, into)
}

func env(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}

func main() {
	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		identity, err := KeywayIdentity(r)
		if err != nil {
			w.WriteHeader(http.StatusUnauthorized)
			json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
			return
		}
		json.NewEncoder(w).Encode(map[string]any{
			"user":     nilIfEmpty(identity.Subject),
			"username": nilIfEmpty(identity.PreferredUsername),
			"roles":    append([]string{}, identity.Roles...),
			"token":    nilIfEmpty(identity.TokenKind),
		})
	})
	http.ListenAndServe(":"+env("PORT", "8080"), nil)
}

func nilIfEmpty(value string) any {
	if value == "" {
		return nil
	}
	return value
}
