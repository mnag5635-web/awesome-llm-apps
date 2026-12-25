# Groundwork

Three tools for deciding what to build, what to publish and what to trust. It runs on your own computer, with Ollama or a cloud model.

![Evidence Graph showing three fictional land records that disagree about a parcel's size](docs/evidence-graph.png)

| Tool | What it does | Reworked from |
| --- | --- | --- |
| **Signal Radar** | Ranks fresh stories for four topics, shows why each one ranked, and turns the one you pick into a video plan in English, Telugu, Hindi or Tamil | `always_on_hn_briefing_agent`, `devpulse_ai` |
| **Venture Scout** | Tests a startup idea for the US or India: 36-month numbers, live evidence, the case against, cheap experiments and a score | `ai_vc_due_diligence_agent_team` |
| **Evidence Graph** | Reads deeds, records, PDFs and text files, maps every fact to its exact words, and flags where documents disagree | `knowledge_graph_rag_citations` |

## Start

**Windows:** double-click `start.bat`. It needs Python 3.10 or newer.

**Mac or Linux:**

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python run.py
```

Your browser opens http://127.0.0.1:8765. For a free local model, install [Ollama](https://ollama.com) and pull any chat model. For a cloud model, copy `.env.example` to `.env` and add a key. The model menu is read live from the provider.

## What works without an AI model

Story ranking, the 36-month numbers, evidence collection, the land record reader, the map and disagreement checks. Video plans, the venture memo and written answers need a model.

## What changed from the originals

- **No stale news.** Undated and out-of-window items are dropped, ages are shown, and any search that fails is named on screen.
- **Code does the arithmetic.** The model never calculates projections or the total score.
- **Citations are checked.** References to sources that don't exist are struck out, and figures without a source are listed.
- **Facts need proof.** A fact from the model is rejected unless its quote and value are in the document.
- **Units are understood.** Acres, cents, guntas, hectares, square yards and square feet are compared as the same measure.
- **No Neo4j, no search API key, no single AI vendor.**

## Limits

- Venture Scout reads headlines, not full articles. Treat its memo as a list of things to check.
- Evidence Graph is not legal advice. Scanned pages need OCR first; [Docling](https://github.com/docling-project/docling) can do that. The built-in land reader expects English labels such as "Survey No" and "Extent".
- Google News feeds are licensed for personal, non-commercial use. Replace that source with a licensed news API before selling anything built on this.
- With a cloud model, the text you analyze is sent to that provider. With Ollama it stays on your computer.

## Customize

Edit `lenses.json` to change topics, searches and keywords. Run the tests with `pip install -r requirements-dev.txt` and `python -m pytest`.

## License

Apache-2.0, like the [original collection](https://github.com/Shubhamsaboo/awesome-llm-apps) by Shubham Saboo and contributors. The Archivo typeface is under the SIL Open Font License (`web/archivo-LICENSE.txt`). The sample land records are fictional.
