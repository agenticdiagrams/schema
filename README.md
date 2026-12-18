# @agenticdiagrams/schema

TypeScript types, JSON Schema, and validation for [`.agentic.yaml`](docs/spec.md) diagram files.

## Install

```bash
npm install @agenticdiagrams/schema
```

## Usage

### Types

```ts
import type { AgenticYaml, AgenticNode, AgenticEdge } from '@agenticdiagrams/schema';
```

### Validation

Validate a parsed YAML object for structure and identity references.

```ts
import * as yaml from 'js-yaml';
import { validate } from '@agenticdiagrams/schema';

const doc = yaml.load(yamlString);
const result = validate(doc);

if (!result.valid) {
  console.error(result.errors);
}
```

Use `validateIdentities(doc)` to check optional edge and step IDs and directed
edge references independently of structural validation. It accepts parsed
objects and reports invalid fields by JSON Pointer path. Browser clients can
import this function from `@agenticdiagrams/schema/identity` to avoid loading
the full JSON Schema compiler and generating code at runtime.

For a browser or CSP-constrained runtime, import `validateExtensions` from
`@agenticdiagrams/schema/extensions`. It checks [portable extension maps](docs/spec.md#portable-extensions)
on parsed documents or document-shaped subsets without loading Ajv. The main
`validate()` entry point runs the extension, structure and identity checks.

### JSON Schema

Use the JSON Schema directly for editor support or other tools:

```ts
import schema from '@agenticdiagrams/schema/schema.json';
```

The public schema is at `https://agenticdiagrams.com/schemas/agentic/0.1.json`.
Use the package validator for reference checks and the exact UTF-8 byte limit
on IDs.

## What's in the box

| Export                 | Description                              |
| ---------------------- | ---------------------------------------- |
| `AgenticYaml`          | Root document type                       |
| `AgenticNode`          | Node definition                          |
| `AgenticEdge`          | Edge (connection) definition             |
| `AgenticScenario`      | Flow scenario with steps                 |
| `AgenticLayout`        | Layout hints (positions, sizes, styles)  |
| `validate()`           | Structure and stable identity validation |
| `validateIdentities()` | Stable ID and reference checks           |

## Spec

See the full [Agentic YAML Specification v0.1](docs/spec.md).

## Examples

The [`examples/`](examples/) directory contains complete diagram files.

- **[simple-agent](examples/simple-agent.agentic.yaml)** — Support bot with knowledge base search
- **[multi-agent-with-guardrails](examples/multi-agent-with-guardrails.agentic.yaml)** — Pipeline with input/output guardrails and human approval
- **[kitchen-manager](examples/kitchen-manager.agentic.yaml)** — Multi-agent system with MCP tools and parallel scenarios
- **[namespaced-extensions](examples/namespaced-extensions.json)** — Portable data on the document, nodes, both edge forms and scenarios, using the JSON subset of YAML.

## Minimum valid document

```yaml
agentic: '0.1'
```

A practical minimum:

```yaml
agentic: '0.1'
nodes:
  my-agent:
    type: agent
    edges:
      - to: my-tool
  my-tool:
    type: tool
    sub_type: mcp
```

## License

MIT
