package gateway

import (
	"crypto/hmac"
	"crypto/sha1"
	"crypto/sha256"
	"crypto/sha512"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"hash"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// HeaderRule은 요청에 붙일 확장 헤더 하나다. Kind는 env, file, value, sign, provider 가운데 하나다.
type HeaderRule struct {
	Name, Kind, Source string
	Sign               *SignRule
}

// SignRule은 계정을 salt로 서명해 토큰을 만드는 규칙이다. 기본값과 검사는 ojak이 정한다.
type SignRule struct {
	Account, AccountEnv, SaltEnv, SaltFile, SaltEncoding, Algorithm string
	ExpiresInSeconds                                                int
	Milliseconds                                                    bool
	Message, Token, Encoding, Claims                                string
	PerRequest                                                      bool
}

var providers sync.Map

// RegisterHeaderProvider는 ojak.yaml의 provider에 적은 이름으로 함수를 등록한다. HTTPClient를 만들기 전에 등록해야 한다.
func RegisterHeaderProvider(name string, provider func(method, path string) (string, error)) {
	providers.Store(name, provider)
}

type extraHeader struct {
	name  string
	value func(method, path string) (string, error)
}

var encodedSalt = map[string]*regexp.Regexp{
	"hex":    regexp.MustCompile(`^(?:[0-9a-fA-F]{2})+$`),
	"base64": regexp.MustCompile(`^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$`),
}
var safeValue = regexp.MustCompile(`^[\t\x20-\x7e]*$`)
var placeholder = regexp.MustCompile(`\{(account|issuedAt|expiresAt|salt|signature)\}`)

// compileHeaders는 없는 환경 변수, 파일, 함수가 있으면 서비스를 시작하지 않는다. 값은 오류 메시지에 넣지 않는다.
func compileHeaders(rules []HeaderRule) []extraHeader {
	out := make([]extraHeader, len(rules))
	for i, rule := range rules {
		out[i] = extraHeader{rule.Name, compileHeader(rule)}
	}
	return out
}

func compileHeader(rule HeaderRule) func(string, string) (string, error) {
	var value func(string, string) (string, error)
	switch rule.Kind {
	case "value":
		value = func(string, string) (string, error) { return rule.Source, nil }
	case "env":
		found := Required(rule.Source)
		value = func(string, string) (string, error) { return found, nil }
	case "file":
		value = func(string, string) (string, error) { return readSecret(rule.Source) }
	case "provider":
		provider, ok := providers.Load(rule.Source)
		if !ok {
			panic("The service does not start because no header provider is registered: " + rule.Source)
		}
		value = provider.(func(string, string) (string, error))
	case "sign":
		value = signer(*rule.Sign)
	default:
		panic("Unknown header kind: " + rule.Kind + ". Update the common package")
	}
	checked := func(method, path string) (string, error) {
		text, err := value(method, path)
		if err != nil {
			return "", err
		}
		if !safeValue.MatchString(text) {
			return "", fmt.Errorf("the value of the header %s contains characters that cannot be put into a header", rule.Name)
		}
		return text, nil
	}
	if rule.Kind == "provider" {
		return checked
	}
	// 시작할 때 한 번 만들어 잘못된 설정을 바로 알린다.
	first, err := checked("", "")
	if err != nil {
		panic("The service does not start: " + err.Error())
	}
	if rule.Kind == "file" || (rule.Kind == "sign" && rule.Sign.PerRequest) {
		return checked
	}
	return func(string, string) (string, error) { return first, nil }
}

func readSecret(file string) (string, error) {
	content, err := os.ReadFile(file)
	if err != nil {
		return "", fmt.Errorf("the header file cannot be read: %s: %w", file, err)
	}
	text := strings.TrimRight(string(content), "\r\n")
	if text == "" {
		return "", fmt.Errorf("the header file is empty: %s", file)
	}
	return text, nil
}

func signer(sign SignRule) func(string, string) (string, error) {
	account := sign.Account
	if account == "" {
		account = Required(sign.AccountEnv)
	}
	fixed := ""
	if sign.SaltFile == "" {
		fixed = Required(sign.SaltEnv)
	}
	return func(string, string) (string, error) {
		salt := fixed
		if sign.SaltFile != "" {
			var err error
			if salt, err = readSecret(sign.SaltFile); err != nil {
				return "", err
			}
		}
		return signToken(sign, account, salt, time.Now())
	}
}

func signToken(sign SignRule, account, salt string, now time.Time) (string, error) {
	key := []byte(salt)
	var err error
	switch sign.SaltEncoding {
	case "hex":
		key, err = hex.DecodeString(salt)
	case "base64":
		key, err = base64.StdEncoding.DecodeString(salt)
	}
	// 디코더마다 받는 형식이 달라 네 언어에서 같은 형식만 받는다. 오류에 salt를 넣지 않는다.
	if form, ok := encodedSalt[sign.SaltEncoding]; ok && (err != nil || !form.MatchString(salt)) {
		return "", fmt.Errorf("the salt is not %s text", sign.SaltEncoding)
	}
	if len(key) == 0 {
		return "", fmt.Errorf("the salt is empty")
	}
	var algorithm func() hash.Hash
	switch {
	case strings.HasSuffix(sign.Algorithm, "512"):
		algorithm = sha512.New
	case strings.HasSuffix(sign.Algorithm, "sha1"):
		algorithm = sha1.New
	default:
		algorithm = sha256.New
	}
	digest := func(message string, keyed bool) []byte {
		h := algorithm()
		if keyed {
			h = hmac.New(algorithm, key)
		}
		h.Write([]byte(message))
		return h.Sum(nil)
	}
	issued := now.Unix()
	if strings.HasPrefix(sign.Algorithm, "jwt-") {
		url := base64.RawURLEncoding
		head := `{"alg":"HS` + sign.Algorithm[len(sign.Algorithm)-3:] + `","typ":"JWT"}`
		expires := ""
		if sign.ExpiresInSeconds > 0 {
			expires = `,"exp":` + strconv.FormatInt(issued+int64(sign.ExpiresInSeconds), 10)
		}
		payload := `{"sub":"` + jsonText(account) + `","iat":` + strconv.FormatInt(issued, 10) + expires + sign.Claims + `}`
		body := url.EncodeToString([]byte(head)) + "." + url.EncodeToString([]byte(payload))
		return body + "." + url.EncodeToString(digest(body, true)), nil
	}
	unit := int64(1)
	if sign.Milliseconds {
		unit = 1000
	}
	values := map[string]string{"{account}": account, "{issuedAt}": strconv.FormatInt(issued*unit, 10),
		"{expiresAt}": strconv.FormatInt((issued+int64(sign.ExpiresInSeconds))*unit, 10), "{salt}": salt}
	// 한 번만 바꾼다. 계정에 {salt} 같은 글자가 있어도 다시 바꾸지 않는다.
	fill := func(text string) string {
		return placeholder.ReplaceAllStringFunc(text, func(name string) string {
			if v, ok := values[name]; ok {
				return v
			}
			return name
		})
	}
	sum := digest(fill(sign.Message), strings.HasPrefix(sign.Algorithm, "hmac-"))
	switch sign.Encoding {
	case "base64":
		values["{signature}"] = base64.StdEncoding.EncodeToString(sum)
	case "base64url":
		values["{signature}"] = base64.RawURLEncoding.EncodeToString(sum)
	default:
		values["{signature}"] = hex.EncodeToString(sum)
	}
	return fill(sign.Token), nil
}

func jsonText(text string) string {
	var out strings.Builder
	for _, c := range text {
		switch {
		case c == '"' || c == '\\':
			out.WriteByte('\\')
			out.WriteRune(c)
		case c < 0x20:
			fmt.Fprintf(&out, `\u%04x`, c)
		default:
			out.WriteRune(c)
		}
	}
	return out.String()
}
