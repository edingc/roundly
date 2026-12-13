package httpx

import (
	"net"
	"net/http"
)

// ClientIP is the address to rate-limit or log against.
//
// chi's RealIP middleware has already resolved X-Forwarded-For/X-Real-IP into
// RemoteAddr where a trusted proxy set one, so this only has to split the
// host from the port — and do it correctly for a bracketed IPv6 address
// (`[::1]:8080`), which a naive split on the first colon would not.
func ClientIP(r *http.Request) string {
	if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		return host
	}
	return r.RemoteAddr
}
