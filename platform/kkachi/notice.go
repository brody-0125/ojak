package main

import (
	"embed"
	"encoding/json"
	"html/template"
	"net/http"
	"path"
	"strings"
)

// 포털 화면에서 고른 언어를 담는 쿠키. 이름은 portal/src/i18n/locales.ts와 같다.
const localeCookie = "ojak-locale"
const defaultLocale = "en"

// 언어를 더하려면 messages/에 파일을 하나 더 둔다.
//
//go:embed messages/*.json
var messageFiles embed.FS

type text struct{ Title, Text string }

type messages struct {
	Notices             map[string]text
	OpenPortal, Another string
}

var locales = readMessages()

func readMessages() map[string]messages {
	found := map[string]messages{}
	files, _ := messageFiles.ReadDir("messages")
	for _, file := range files {
		raw, _ := messageFiles.ReadFile("messages/" + file.Name())
		var m messages
		if err := json.Unmarshal(raw, &m); err != nil {
			panic(file.Name() + ": " + err.Error())
		}
		found[strings.TrimSuffix(file.Name(), path.Ext(file.Name()))] = m
	}
	return found
}

// localeOf는 화면에서 고른 언어를 먼저 보고, 없으면 브라우저가 적어 보낸 순서를 따른다. 브라우저는 원하는 언어부터 적는다.
func localeOf(r *http.Request) string {
	if chosen, err := r.Cookie(localeCookie); err == nil {
		if _, ok := locales[chosen.Value]; ok {
			return chosen.Value
		}
	}
	for _, one := range strings.Split(r.Header.Get("Accept-Language"), ",") {
		tag, _, _ := strings.Cut(one, ";")
		language, _, _ := strings.Cut(strings.TrimSpace(tag), "-")
		if _, ok := locales[strings.ToLower(language)]; ok {
			return strings.ToLower(language)
		}
	}
	return defaultLocale
}

var notice = template.Must(template.New("").Parse(`<!doctype html>
<html lang="{{.Locale}}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>{{.Title}} - Ojak</title>
<style>:root{color-scheme:light dark}body{font:16px/1.6 system-ui,sans-serif;max-width:32rem;margin:20vh auto;padding:0 1.5rem;word-break:keep-all}h1{font-size:1.5rem}button{font:inherit;padding:.4rem 1rem}</style>
<h1>{{.Title}}</h1><p>{{.Text}}</p>
{{if .Switch}}<form method="post" action="/-/logout"><button>{{.Another}}</button></form>{{else}}<p><a href="/">{{.OpenPortal}}</a></p>{{end}}
</html>
`))

// page는 사람이 연 주소에 이유와 다음에 할 일을 보여 준다. who가 있으면 다른 계정으로 로그인하는 버튼을 둔다.
func page(w http.ResponseWriter, r *http.Request, status int, name, who string) {
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
	h.Set("X-Content-Type-Options", "nosniff")
	locale := localeOf(r)
	m := locales[locale]
	said := m.Notices[name]
	w.WriteHeader(status)
	_ = notice.Execute(w, map[string]any{"Locale": locale, "Title": said.Title, "Text": strings.ReplaceAll(said.Text, "{name}", who), "Switch": who != "", "Another": m.Another, "OpenPortal": m.OpenPortal})
}
