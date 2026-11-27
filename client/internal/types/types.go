package types

import "fmt"

// Node represents an article or entity in the knowledge graph.
type Node struct {
	ID          string   `json:"id"`
	Table       string   `json:"table"`
	Content     string   `json:"content,omitempty"`
	Name        string   `json:"name,omitempty"`
	Type        string   `json:"type,omitempty"`
	Description string   `json:"description,omitempty"`
	Summary     string   `json:"summary,omitempty"`
	Source      string   `json:"source,omitempty"`
	Evidence    []string `json:"evidence,omitempty"`
	FreshnessAt string   `json:"freshness_at,omitempty"`
}

// Edge represents a relationship between two graph records.
type Edge struct {
	ID          string `json:"id"`
	Table       string `json:"table"`
	From        string `json:"from"`
	To          string `json:"to"`
	Context     string `json:"context,omitempty"`
	Count       *int   `json:"count,omitempty"` // Inline link occurrences for references edges.
	FreshnessAt string `json:"freshness_at,omitempty"`
}

// UnprocessedChunk is source evidence that has not entered the knowledge graph.
type UnprocessedChunk struct {
	ID          string   `json:"id"`
	Table       string   `json:"table,omitempty"`
	IntakeID    string   `json:"intake_id"`
	ChunkIndex  int      `json:"chunk_index"`
	TotalChunks int      `json:"total_chunks"`
	Content     string   `json:"content"`
	Source      string   `json:"source,omitempty"`
	Hints       []string `json:"hints,omitempty"`
	CapturedAt  string   `json:"captured_at,omitempty"`
	Unprocessed bool     `json:"unprocessed"`
}

// Context keeps graph records separate from unprocessed intake evidence.
type Context struct {
	Nodes       []Node             `json:"nodes"`
	Edges       []Edge             `json:"edges"`
	Unprocessed []UnprocessedChunk `json:"unprocessed"`
}

// AssistantResponse is the assistant's part of a conversation exchange.
type AssistantResponse struct {
	Response string   `json:"response"`
	Context  *Context `json:"context,omitempty"`
}

// Exchange is a single user/assistant turn in conversation history.
type Exchange struct {
	User      string            `json:"user"`
	Assistant AssistantResponse `json:"assistant"`
}

// --- Request types ---

// IngestRequest is the payload for POST /ingest.
type IngestRequest struct {
	Text       string   `json:"text"`
	Hints      []string `json:"hints,omitempty"`
	CapturedAt string   `json:"captured_at"`
}

// RecallRequest is the payload for POST /recall.
type RecallRequest struct {
	Question string   `json:"question"`
	Hints    []string `json:"hints,omitempty"`
}

// ConverseRequest is the payload for POST /converse.
type ConverseRequest struct {
	Message string     `json:"message"`
	History []Exchange `json:"history"`
}

// --- Response types ---

// IngestResponse is returned after synchronous intake staging.
type IngestResponse struct {
	ChunksStored int `json:"chunks_stored"`
}

// RecallResponse is returned by POST /recall.
type RecallResponse struct {
	Answer  string   `json:"answer"`
	Context *Context `json:"context,omitempty"`
}

// ConverseResponse is returned by POST /converse.
type ConverseResponse struct {
	Response string   `json:"response"`
	Context  *Context `json:"context,omitempty"`
}

// Connection is a single edge + the node on the other end, returned by /graph/{id}.
type Connection struct {
	Edge Edge `json:"edge"`
	Node Node `json:"node"`
}

// GraphResponse is returned by GET /graph/{id}.
type GraphResponse struct {
	Node        Node         `json:"node"`
	Connections []Connection `json:"connections"`
}

// NodeLabel returns a human-readable label for a node, preferring Name, then
// Content (truncated to 60 chars), and falling back to ID.
func NodeLabel(n Node) string {
	if n.Name != "" {
		return n.Name
	}
	if n.Content != "" {
		runes := []rune(n.Content)
		if len(runes) > 60 {
			return string(runes[:57]) + "..."
		}
		return n.Content
	}
	return n.ID
}

// EdgeLabel returns the edge type and its reference count, when set.
func EdgeLabel(e Edge) string {
	if e.Table == "references" && e.Count != nil {
		return fmt.Sprintf("%s ×%d", e.Table, *e.Count)
	}
	return e.Table
}
