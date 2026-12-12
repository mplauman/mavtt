# Infrastructure

Deploys the application to a Kubernetes environment as described in
[deployment shape](../AGENTS.md#deployment-shape).

## Ground rules

- **Never** run `terraform` commands that change infrastructure or state; plan
  only
- **Never** run `kubectl` commands that change state; read-only commands are
  fine
- **Never** store secrets in the repo
- The application **must not** depend on this infrastructure
  - It **must always** be runnable with a plain `docker run`
