package httpx

import (
	"net/http"
	"testing"
)

func TestClientIP(t *testing.T) {
	cases := map[string]struct {
		remoteAddr string
		want       string
	}{
		"ipv4 with port":           {"203.0.113.7:51000", "203.0.113.7"},
		"bracketed ipv6 with port": {"[2001:db8::1]:51000", "2001:db8::1"},
		"no port":                  {"203.0.113.7", "203.0.113.7"},
	}

	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			r := &http.Request{RemoteAddr: tc.remoteAddr}
			if got := ClientIP(r); got != tc.want {
				t.Errorf("ClientIP(%q) = %q, want %q", tc.remoteAddr, got, tc.want)
			}
		})
	}
}
