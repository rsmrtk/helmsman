package view

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestDidYouMean(t *testing.T) {
	known := []string{"quit", "pods", "po", "deployments", "ns", "ctx"}
	assert.Equal(t, "quit", didYouMean("qiut", known))
	assert.Equal(t, "pods", didYouMean("podz", known))
	assert.Equal(t, "", didYouMean("zzzzzzzz", known))
	assert.Equal(t, "", didYouMean("qq", []string{"quit", "pods"}), "too far to be a typo")
}
