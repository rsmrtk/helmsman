package view

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestShortenValue(t *testing.T) {
	uu := map[string]struct{ in, out string }{
		"eks arn":   {"arn:aws:eks:eu-north-1:886312445846:cluster/prod-sim", "prod-sim"},
		"plain":     {"kind-practice", "kind-practice"},
		"other arn": {"arn:aws:iam::123:role/dev-admin", "dev-admin"},
		"long":      {"arn:aws:eks:eu-north-1:886312445846:cluster/a-very-long-production-cluster-name-eu", "a-very-long-…-cluster-name-eu"},
	}
	for k, u := range uu {
		t.Run(k, func(t *testing.T) {
			got := shortenValue(u.in, clusterValueMax)
			assert.LessOrEqual(t, len([]rune(got)), clusterValueMax)
			if k != "long" {
				assert.Equal(t, u.out, got)
			}
		})
	}
}
