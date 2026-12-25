# 10. Voice and Realtime AI

Hold a spoken conversation that feels natural: answer fast, stop when interrupted, and never leave dead air. A great model with a two-second gap feels broken.

## 1. Bottom Line (30-Second Summary)

**Use it when**

- Hands or eyes are busy: driving, warehouses, phone support, accessibility.
- The task is short and spoken today: booking, status, triage, reminders.
- You can hand over to a person in one step.

**Do not use it when**

- The answer is a list, a table or a code. Send it to a screen.
- Exact strings matter (email addresses, serial numbers) and there is no second channel to confirm them.
- You have not checked consent rules for recording and synthetic voices in each country you serve.

**The one thing to remember:** the hard part is turn-taking, not speech recognition. Decide when the user has finished, and what happens when they speak again.

## 2. Reference Architecture

```mermaid
flowchart TD
    MIC[Caller audio] -->|WebRTC or SIP| T[Transport, echo cancellation]
    T --> VAD[Voice activity detection]
    VAD --> STT[Streaming speech to text]
    STT --> EOT{Turn finished?}
    VAD --> EOT
    EOT -->|no| STT
    EOT -->|yes| LLM[LLM, streaming]
    STT -.->|speculative start on stable partial| LLM
    LLM --> SEN[Sentence splitter]
    LLM -->|tool needed| TOOL[Tool call]
    TOOL -.->|over 700 ms| FILL[Short filler phrase]
    SEN --> TTS[Streaming text to speech]
    FILL --> TTS
    TTS --> BUF[Playback buffer with word timestamps]
    BUF --> SPK[Caller hears]
    VAD -->|user speaks during playback| INT[Interrupt]
    INT -->|cancel| LLM
    INT -->|cancel| TTS
    INT -->|flush| BUF
    INT --> HIST[(History keeps only the words that were heard)]
    TTS -.->|provider down| TTS2[Second voice provider]
    TTS2 --> BUF
    LLM -.->|provider down| SMALL[Small co-located model]
    SMALL --> SEN
    LLM -.->|two failures| HUM[Transfer to a person with summary]
```

**Cascade or speech-to-speech?**

| Property | Cascade (STT, LLM, TTS) | Speech-to-speech model |
|---|---|---|
| Latency | Sum of three stages, reduced by streaming | One model, usually lower |
| Control | Text at each step: guardrails, logs, tools, any LLM | Harder to inspect or constrain |
| Tone and emotion | Lost at transcription | Kept |
| Cost | Three meters | About $0.05 per minute for gpt-live-1.2 ([OpenAI](https://developers.openai.com/api/docs/pricing)) |
| Choose for | Regulated or tool-heavy tasks | Companionship, tutoring, short simple tasks |

**What is "fast enough"?** People leave gaps of roughly 200 ms between turns ([PNAS](https://www.pnas.org/doi/10.1073/pnas.0903616106)). A widely used practitioner guide works through a typical cascade at 1,293 ms voice to voice, treats 1,500 ms as a reasonable target, and reaches about 500 ms only with all models co-located ([Voice AI and Voice Agents](https://voiceaiandvoiceagents.com/)). So "sub-500 ms" is an infrastructure decision, not a prompt setting.

**Interruption must do three things at once:** cancel generation, flush the buffer, and cut the history to what the caller heard. Most teams forget the third. The model then believes it has said something the user never heard.

## 3. Production Numbers & Budget Table

| Stage | p50 | p95 | Basis |
|---|---|---|---|
| Transport, microphone to server | 60 ms | 150 ms | Planning estimate: WebRTC in region. The phone network adds 100–200 ms |
| End-of-turn decision | 250 ms | 700 ms | Planning estimate: turn model plus silence timeout |
| Final transcript | 80 ms | 200 ms | Planning estimate: streaming STT |
| LLM to first sentence | 400 ms | 900 ms | Planning estimate: small or mid-size model, 1–2K tokens, cached prefix |
| TTS first audio | 120 ms | 300 ms | Planning estimate: streaming TTS |
| Playback to ear | 80 ms | 150 ms | Planning estimate: jitter buffer and device |
| Voice to voice, hosted APIs | 1.0 s | 1.8 s | Planning estimate: p95 is not the sum of stage p95s |
| Voice to voice, co-located small models | 0.5 s | 0.9 s | Planning estimate: consistent with the 500 ms figure cited above |
| Stop speaking after an interruption | 150 ms | 300 ms | Planning estimate: your target, measured at the caller's side |

| Budget item | Value | Basis |
|---|---|---|
| Cost per 1K calls of 3 minutes | About $150 | Planning estimate: $0.05 per minute, with telephony, tools and any backend model extra |
| Transport ceiling | One-way delay up to 150 ms is acceptable for most uses | Cited: [ITU-T G.114](https://www.itu.int/rec/dologin_pub.asp?lang=e&id=T-REC-G.114-200005-S!!PDF-F&type=items) |
| Failure budget | ≤ 1% of calls with more than 3 s of dead air, ≤ 3% false interruptions per turn | Planning estimate |
| First bottleneck | Concurrency limits at STT and TTS providers. One call holds both for its full duration | Planning estimate: load test with real call lengths |

## 4. Top 5 Production Failure Modes & Mitigations

| Failure Mode | Symptom | Root Cause | Concrete Fix |
|---|---|---|---|
| Agent cuts people off | Callers repeat themselves, especially when reading out numbers | A fixed silence timeout treats a thinking pause as the end. In one benchmark, Silero VAD detected 97.2% of turn ends but also fired on 93.5% of pauses, against 82.5% and 11.8% for a turn-detection model ([arXiv 2610.20172](https://arxiv.org/html/2610.20172)) | Combine a turn model with a silence fallback, extend the timeout to 1.5–2 s while collecting digits or addresses |
| Agent talks to itself | It interrupts itself or answers its own words | Echo from the speaker returns to the microphone | Echo cancellation on the client, ignore speech that matches current playback, test on speakerphone |
| Agent ignores interruptions | It keeps talking for seconds after "stop" | Audio already sent to the client keeps playing | Send at most 200–300 ms ahead, implement a client-side flush, measure stop time at the ear and not on the server |
| Dead air during tool calls | Callers say "hello?" or hang up | A 3-second lookup with nothing to say | Speak a short, truthful filler after 700 ms, start likely lookups early, hard timeout at 4 s with an alternative |
| Wrong entity acted on | Appointment booked for the wrong date or name | Speech recognition errors go straight into tool arguments | Read back critical values, spell out names, confirm by SMS before anything irreversible, supply expected terms to the recogniser |

## 5. Implementation Checklist

- [ ] Voice-to-voice latency measured from recordings at the caller's side, as p50 and p95
- [ ] Turn detection tested on real pauses: digits, addresses, hesitation, second-language speakers
- [ ] An interruption cancels LLM and TTS, flushes playback and trims history to the words heard
- [ ] Filler phrase after 700 ms, and no filler that claims something untrue
- [ ] Critical values read back before any side effect
- [ ] Second provider for STT and TTS, with failover tested during a live call
- [ ] Transfer to a person works in one step and passes a summary
- [ ] Test set of real audio with noise, accents, speakerphone and packet loss at 3%
- [ ] Callers are told they are speaking to an AI, and recording consent is stored
- [ ] Regions placed so that transport, STT, LLM and TTS are near each other

## 6. Staff / Principal Interview Traps

### Trap 1: "Design a voice agent with less than 500 ms latency."

**Sounds right:** "Pick the fastest STT, LLM and TTS, and stream everything."

**High-bar answer:** First I define it: from the end of the user's speech to the first audio at the user's ear, p50 or p95? Then I do the budget. Transport and playback take about 140 ms, and end-of-turn detection takes 200 ms or more, so 160 ms is left for STT, LLM and TTS together. Hosted APIs across the internet will not fit. I need co-located small models, or a speech-to-speech model, plus speculative generation on stable partial transcripts. That has a price in quality, cost and wasted tokens. So I would ask whether the product needs it. For booking a table, 1 second with correct turn-taking beats 500 ms with interruptions.

### Trap 2: "How do you handle interruptions?"

**Sounds right:** "Stop the TTS when VAD detects speech."

**High-bar answer:** Detecting is the easy part. First, is it an interruption at all? "Mhm" and a cough are not, so I pause playback at once and decide within about 200 ms whether to resume or stop. Second, I have to flush audio already on the client, or the user hears two more seconds. Third, state: I cut the assistant message at the last word played, using TTS timestamps. Fourth, side effects: if a tool call was running, cancelling the speech does not undo the booking, so it either completes and is reported, or it is compensated. I would test each of those four on its own.

### Trap 3: "Why not just use a speech-to-speech model?"

**Sounds right:** "Yes, it is faster and simpler."

**High-bar answer:** It is faster and more natural, and I would prototype on it. For production I look at what I lose. There may be no reliable text before the audio is spoken, so I cannot check a sentence before the caller hears it. Swapping the LLM, or fine-tuning one part, is harder. Debugging depends on a transcript that is generated separately and may differ from what was said. For a bank I would choose the cascade and work on its latency. For a language tutor, where tone is the product, I would choose speech-to-speech. A hybrid also works: speech-to-speech for conversation, with tools and approvals enforced in our own backend.

## 7. Runnable Blueprint Link

There is no voice blueprint in v1, because one without real audio would teach the wrong lessons. The parts you need off the call path exist: [`blueprints/02_resilient_llm_gateway`](../../blueprints/02_resilient_llm_gateway/README.md) for streaming with first-token fallback, and [`blueprints/04_tool_agent_with_guardrails`](../../blueprints/04_tool_agent_with_guardrails/README.md) for confirmation before side effects.

## Further Reading

- [Voice AI and Voice Agents: An Illustrated Primer](https://voiceaiandvoiceagents.com/): the most complete public treatment of the latency budget.
- [Voice agent with RAG and safety guardrails, NVIDIA](https://developer.nvidia.com/blog/how-to-build-a-voice-agent-with-rag-and-safety-guardrails): a full pipeline with open models.
- [How BMW is testing small models for in-vehicle voice, Google Cloud](https://cloud.google.com/blog/topics/manufacturing/how-bmw-is-testing-slms-not-llms-for-in-vehicle-voice-commands): when the network is unreliable and the model must be local.
- [An open realtime voice you can run yourself, Hugging Face](https://huggingface.co/spaces/HuggingFaceM4/hugging-voice): a live demo to compare against your own latency.
- [Universals and cultural variation in turn-taking, PNAS](https://www.pnas.org/doi/10.1073/pnas.0903616106): measured gaps between speakers in ten languages.
