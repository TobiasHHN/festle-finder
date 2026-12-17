// Package emulatortest holds the integration tests of feature 017. They run the real
// cmd/api binary against the local AWS Emulator and are compiled only with the build tag
// "emulator" (run them with: bash scripts/emulator/test.sh). Without the tag this package is
// empty, so `go vet ./...` and `go test ./...` never try to reach an emulator.
package emulatortest
