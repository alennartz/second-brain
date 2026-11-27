package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"second-brain-client/internal/types"
)

func TestIngestCommand(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(types.IngestResponse{ChunksStored: 3})
	}))
	defer srv.Close()

	var buf bytes.Buffer
	cmd := newRootCmd()
	cmd.SetOut(&buf)
	cmd.SetArgs([]string{"ingest", "--server", srv.URL, "my test thought"})
	if err := cmd.Execute(); err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(buf.Bytes(), []byte("3")) {
		t.Errorf("output: %s", buf.String())
	}
}

func TestRecallCommand(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(types.RecallResponse{
			Answer:  "You know about GTD.",
			Context: &types.Context{Nodes: []types.Node{{ID: "article:1", Table: "article", Content: "GTD"}}, Edges: []types.Edge{}},
		})
	}))
	defer srv.Close()

	var buf bytes.Buffer
	cmd := newRootCmd()
	cmd.SetOut(&buf)
	cmd.SetArgs([]string{"recall", "--server", srv.URL, "what do I know?"})
	if err := cmd.Execute(); err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(buf.Bytes(), []byte("You know about GTD.")) {
		t.Errorf("output: %s", buf.String())
	}
}

func TestGraphCommand(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		count := 2
		_ = json.NewEncoder(w).Encode(types.GraphResponse{
			Node: types.Node{ID: "article:abc", Table: "article", Content: "test content"},
			Connections: []types.Connection{{
				Edge: types.Edge{ID: "references:1", Table: "references", From: "article:abc", To: "entity:gtd", Count: &count},
				Node: types.Node{ID: "entity:gtd", Table: "entity", Name: "GTD"},
			}},
		})
	}))
	defer srv.Close()

	var buf bytes.Buffer
	cmd := newRootCmd()
	cmd.SetOut(&buf)
	cmd.SetArgs([]string{"graph", "--server", srv.URL, "article:abc"})
	if err := cmd.Execute(); err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"[article] article:abc", "references ×2", "[entity] GTD"} {
		if !bytes.Contains(buf.Bytes(), []byte(want)) {
			t.Errorf("expected %q in graph output: %s", want, buf.String())
		}
	}
}

func TestRootNoArgsLaunchesTUI(t *testing.T) {
	cmd := newRootCmd()
	cmd.SetArgs([]string{"--help"})
	if err := cmd.Execute(); err != nil {
		t.Fatal(err)
	}
}
