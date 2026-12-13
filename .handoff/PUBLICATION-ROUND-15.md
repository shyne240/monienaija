# Publication — Round 15 revision folder

**Commit published:** `f62e0286` (walkthrough docs at `1e1a6300`).
**Folder name:** `MonieNaija Agent App - Arena 3 A086 Preflight + Round 14 (f62e0286)`
**Folder link:**

```
https://drive.google.com/drive/folders/1M2d92B07ZSXW9FH0LNsD5GAz5CnWzwZ3
```

26 items: 22 screenshots, 1 blocker image, 2 documents, 1 transcript.

This is a NEW folder, not an update of the previous revision
(`1ms5UmrnvSoKfhvhk5hTFkFghIHdzPPog`). Earlier revisions stay untouched so each
round remains independently reviewable.

---

## Documents

**Walkthrough — `EVIDENCE-ROUND-15.md`**

```
https://docs.google.com/document/d/1uNhD8fQTwE3rwANh67eEaVGTR4VfjjBP/edit
```

**Status crosswalk — `DESIGN-STATUS-CROSSWALK.md`** (90 frames, reconciled counts, evidence taxonomy)

```
https://docs.google.com/document/d/1kYJ9Vrv_koQ7iVH5VG_IJkF05SAMRK9_/edit
```

**Enforcement transcript — `settle-gate-output.txt`** (`assertEligible()` against real rows)

```
https://drive.google.com/file/d/1IpNAvZT_Ek-8jgqmVtuyGPLgrZhp_Acc/view
```

---

## Blocker evidence — read this before the A086 row

`A086-web-storage-gate-BLOCKER-not-a-pass.png` is **not** an A086 pass. It records why no live
verdict screenshot exists on web: the claim form refuses to mount because `SecureStorage.getDurable`
throws on web (expo-secure-store is native-only), so the screen reads "Claim recovery storage is
unavailable."

```
https://drive.google.com/file/d/18f7SXAH2NrViHQ3jJUxgy7Q4Yy4qnvCV/view
```

---

## Screenshots — 22 frames

Each `Integrated` frame is the real app against the real API and real database on ordinary
navigation. `Induced` means the real stack with the state deliberately provoked. No frame here is
fixture-substituted.

**A013 — Cash→Wallet recipient, empty** · Integrated

```
https://drive.google.com/file/d/1n-mcIkY8kY3cilIoeO3Ut1OfJrnLkQ84/view
```

**A025 — Wallet→Cash recipient, empty** · Integrated

```
https://drive.google.com/file/d/1v-m2YrdZYWWpt_K5gPH5E6zv1WseDjcH/view
```

**A035 — Cash→Cash recipient + availability notice** · Integrated · **captured before `f62e0286`**

```
https://drive.google.com/file/d/1YSzqYpr22IuL91aAxZLpwV3veLOHRbKn/view
```

**A047 — Claim entry state** · Integrated

```
https://drive.google.com/file/d/18udooM51HDJw9Rqq9lQdb_meYXHNG7__/view
```

**A051 — History, all types** · Integrated

```
https://drive.google.com/file/d/197h7pisFlsZasNxehA4nxqwyZlhSZlXZ/view
```

**A052 — Filter: agent defunding** · Integrated

```
https://drive.google.com/file/d/1TKd1Pol29VZnnWhLFphiQ_yKkv6-c2CP/view
```

**A052 — Filter: agent funding** · Integrated

```
https://drive.google.com/file/d/18mCG3ePeCLY8Ar0i7n8MYyHQG3ZBP52X/view
```

**A053 — Filter: cash in** · Integrated

```
https://drive.google.com/file/d/1skZeMapJRaJsyJlroLhuxgHKdDXyBM7i/view
```

**A054 — Filter: cash out** · Integrated

```
https://drive.google.com/file/d/1e5gjgfyJ9yEOIuII_sOONV-DrqrWxSq5/view
```

**A055 — Filter: cash to cash** · Integrated

```
https://drive.google.com/file/d/1TFf14ShZWV7HPYGMOBpWjvPEq61WHSth/view
```

**A056 — Filter: cash to cash claim** · Integrated

```
https://drive.google.com/file/d/1cEPOhrshpywAPwKfa2GkFnLvr95k79vD/view
```

**A057 — Filter: external bank transfer** · Integrated

```
https://drive.google.com/file/d/15NAunLeA0MF8_9eHXCmdA4Oz4-mDWqnK/view
```

**A058 — Filter: wallet transfer** · Integrated

```
https://drive.google.com/file/d/1yY9mN-ue-39rioTY7wSrKf0u3xSL03Vt/view
```

**A065 — Transaction PIN management** · Integrated

```
https://drive.google.com/file/d/1JUGhUYq1VdGqe7k0hLfpuuwdliILA-5R/view
```

**A066 — Change PIN form** · Integrated

```
https://drive.google.com/file/d/1B8ES79ZrDU-nvw3zNya56Y5rC00yg_ry/view
```

**A067 — Change PIN validation refusal** · **Induced** (2-digit PIN refused by the real validator)

```
https://drive.google.com/file/d/1fU4s4wFRdx-9FetqM6b5FGI7phiqY4c7/view
```

**A070 — Support list** · Integrated

```
https://drive.google.com/file/d/11IHXO_pn0fjTiQT7f4gkJhMu4zl4wHte/view
```

**A071 — New ticket, empty** · Integrated

```
https://drive.google.com/file/d/14kiKvLh0HmW8s9iqkmWhsvoOZuRFc2yN/view
```

**Account page, top** · Integrated

```
https://drive.google.com/file/d/1seUD1FqjUMcGvqC8vRcrKbII7NqPKXPW/view
```

**Layout — 412px max scroll** · Integrated

```
https://drive.google.com/file/d/12MC3ZIpDbD_3Cw6ZGRh8vkWZDBbBh8dC/view
```

**Layout — 412px strip end** · Integrated

```
https://drive.google.com/file/d/1CETN5qWU6BT9JmGz30lzcXdd6GJlasvp/view
```

**Layout — 360px max scroll** · Integrated

```
https://drive.google.com/file/d/1ygcnbIioIbKPF42GG0lizOAIDDoMonRx/view
```

---

## Not published, and why

| Frame | Status |
|---|---|
| A048, A084, A088, A090 | Fixture-only in earlier rounds. Not re-shot this round; the earlier labelled fixtures remain the evidence of record. |
| A001 splash→sign-in, A080 GIF motion | Native-only. A web build cannot establish either. |
| A086 live verdict | Blocked by the web durable-storage gate above. |

**Native Android acceptance remains open. No CI run backs any figure in this revision.**
