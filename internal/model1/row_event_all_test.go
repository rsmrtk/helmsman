package model1

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestSortKeepsAllRowOnTop(t *testing.T) {
	for _, asc := range []bool{true, false} {
		re := NewRowEvents(3)
		re.Add(RowEvent{Row: Row{ID: "airflow", Fields: Fields{"airflow"}}})
		re.Add(RowEvent{Row: Row{ID: "all", Fields: Fields{"[all]"}}})
		re.Add(RowEvent{Row: Row{ID: "zeta", Fields: Fields{"zeta"}}})
		re.Sort("", 0, false, false, false, asc)
		first, _ := re.At(0)
		assert.Equal(t, "all", first.Row.ID, "asc=%v", asc)
	}
}
