package internal

import (
	"go/parser"
	"go/token"
	"io/fs"
	"path/filepath"
	"strings"
	"testing"
)

// domain은 표준 라이브러리와 domain 자신만 import할 수 있다.
func TestDomainDependsOnNothing(t *testing.T) {
	err := filepath.WalkDir("domain", func(path string, d fs.DirEntry, err error) error {
		if err != nil || !strings.HasSuffix(path, ".go") {
			return err
		}
		file, err := parser.ParseFile(token.NewFileSet(), path, nil, parser.ImportsOnly)
		if err != nil {
			return err
		}
		for _, i := range file.Imports {
			name := strings.Trim(i.Path.Value, `"`)
			first, _, _ := strings.Cut(name, "/")
			own := strings.HasPrefix(name, "commerce/promotion/internal/domain/")
			if !own && (strings.Contains(first, ".") || first == "commerce") {
				t.Errorf("%s가 %s를 import한다", path, name)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}
