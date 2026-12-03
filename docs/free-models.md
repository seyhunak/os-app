# Free models

OS writes every brief with free OpenRouter models, through the `os-chat` preset. This is the list it chose from and why. The order lives in [app/src/core/models.ts](../app/src/core/models.ts).

## The list (3 December 2026)

From [openrouter.ai/models?q=free](https://openrouter.ai/models?q=free), text models only (the Lyria models make music):

| Model | Context | Used as | Why |
|---|---|---|---|
| `google/gemma-4-31b-it:free` | 262K | **Main** | A dense 31B instruct model that follows a format closely and doesn't spend the answer budget thinking. Served by Google AI Studio. |
| `nvidia/nemotron-3-ultra-550b-a55b:free` | 1M | **Backup 1** | The largest free model, and strong at ranking; slower, and it thinks first. |
| `nvidia/nemotron-3.5-super-vl:free` | 1M | **Backup 2** | A mid-size Nemotron from another deployment, so it's often up when the other two aren't. |
| `nvidia/nemotron-3.5-lightning:free` | 1M | — | Fast but shallow; misses the goal link. |
| `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 256K | — | A reasoning model with 3B active; thinks for long and leaves little answer. |
| `google/gemma-4-26b-a4b-it:free` | 262K | — | The 4B-active mixture of Gemma 4; the 31B is better at the same speed on free providers. |
| `baidu/ernie-5.5-flash-preview:free` | 1M | — | A preview, which can be withdrawn at any time. |
| `recursive/flint-v1.1:free` | 262K | — | Little track record. |
| `particle-ai/particle-1:free` | 1M | — | Little track record. |
| `scaledown/toolcall:free` | 1M | — | Made for tool calls, not writing. |
| `liquid/lfm-3-1.7b:free` | 262K | — | 1.7B is too small to rank a day well. |
| `openrouter/free` | 200K | Last resort | Picks any free model that's up. |

## How they're used

1. The request goes to `@preset/os-chat` with the three models in `models`, so OpenRouter tries them in order under the preset's rules, including `data_collection: "deny"`.
2. If no provider that doesn't keep prompts can answer, the request goes once more to the same three and then `openrouter/free`, with `data_collection: "allow"`. The brief then says it came through a provider that may keep prompts.
3. If that fails too, no brief is written. There's no unranked fallback.

## Checking the order again

Free models come and go. To check them against the real brief prompt, run the probe with your key; it sends a fixed morning brief to each model and reports time, length and whether it picked out the important items:

```bash
cd app
OPENROUTER_API_KEY=… npx tsx scripts/probe-free-models.ts deny
```

Then update `MAIN_MODEL` and `BACKUP_MODELS` in `models.ts`, and this page.
