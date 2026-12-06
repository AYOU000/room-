# Connect a scoring provider to ROOM

The default Compose configuration leaves scoring disabled. The synthetic demonstration works without an API key or provider account. To run it from the committed checkout, use `bash backend/scripts/week4-demo.sh`.

## Choose the endpoint and model

The backend selects one destination from `EVALUATION_PROVIDER`. The team must approve the particular account, region, model, consent text, cost and data-retention terms before sending speech. The deployment egress allowlist should admit only the selected hostname for scoring.

| Provider value | HTTP destination | Required model capabilities |
|---|---|---|
| `openai` | `https://api.openai.com/v1/chat/completions` | Chat Completions with strict JSON Schema and `max_completion_tokens`. This profile sends `store: false`. |
| `qwen` | `https://<workspace>.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1/chat/completions` | Alibaba Cloud Model Studio **Singapore** workspace. Choose a Qwen model supporting non-streaming JSON object output, `enable_thinking: false` and `max_tokens`. |
| `deepseek` | `https://api.deepseek.com/chat/completions` | Direct DeepSeek Chat Completions with JSON object output, `thinking: {"type":"disabled"}` and `max_tokens`. |

Qwen and DeepSeek receive the allowed output schema in the system message. All three profiles use a separate user message for the topic and pseudonymous speech, require a complete response, and use the same strict server validation and membership mapping. The region and endpoint are part of the privacy decision. Additional Qwen regions and self-hosted gateways require an explicit adapter change and review. [Alibaba Cloud endpoint guide](https://www.alibabacloud.com/help/en/model-studio/compatibility-of-openai-with-dashscope) · [Qwen structured output](https://www.alibabacloud.com/help/en/model-studio/qwen-structured-output) · [DeepSeek JSON output](https://api-docs.deepseek.com/guides/json_mode/) · [DeepSeek Chat Completions](https://api-docs.deepseek.com/api/create-chat-completion/)

## Configure the backend after approval

1. Set `EVALUATION_PROVIDER` to one of the table values and `EVALUATION_MODEL` to the exact reviewed model ID available to that account. For Qwen, set `EVALUATION_QWEN_WORKSPACE` to the workspace ID from the Singapore console. This field accepts one lowercase DNS label. Supply only the label.
2. Inject `EVALUATION_API_KEY` through the server deployment's secret store. Use a key issued for that provider and region. Keep it out of Git, Vite variables, browser storage and diagnostic output.
3. Set `EVALUATION_CONSENT_VERSION` to the notice the team approved for that deployment. Both authenticated participants must already have accepted that version. The current lobby uses `privacy-v1`. If the provider needs a revised notice, coordinate its text and version across the backend and lobby before activation.
4. Apply the additive Prisma migration through the existing migration service. Set `EVALUATION_APPROVED=true` only after sign-off. Use `docker compose config --quiet` to check Compose interpolation without printing credentials. Recreate the backend during a maintenance window with no active debates, because a restart discards in-memory input.
5. For a later approved live acceptance run, use synthetic speech and confirm the chosen model, two member rows, bounded feedback, independently summed totals and terminal purge. This run can incur provider charges. The automated tests in this branch never make that call.

For a future disable or rollback, set `EVALUATION_APPROVED=false` and recreate the backend in a maintenance window. Previously completed scores remain readable. An eligible debate with disabled configuration ends with `PROVIDER_DISABLED`. Missing or stale participant consent produces `CONSENT_REQUIRED`.

## Diagnose an evaluation

Use the authenticated result route and categorical failure code. `INPUT_INELIGIBLE` covers incomplete or insufficient official input. `PROVIDER_ERROR` includes rejected credentials or unsupported request fields. `INVALID_OUTPUT` covers empty, truncated, oversized or schema-invalid answers. `PROVIDER_TIMEOUT` is terminal at 60 seconds. A transient network failure or one of the documented transient HTTP statuses can retry once while a full request fits before expiry. A terminal result cannot be resubmitted from the browser.

For Qwen and DeepSeek, compatibility evidence consists of vendor documentation and local request/response fixtures that exercise each outbound profile, JSON parsing, strict participant scores and error handling. Credentials, model availability, real responses, assessment quality, latency, costs and contractual provider retention still require live acceptance. No model has been approved for production by this assignment.
