# Source workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add track-level official-source discovery, original downloads and bandwidth benchmarks.
**Architecture:** Rust source-specific metadata resolvers and shared bounded transfer/benchmark functions; React workspace accepting a manual track or Spotify metadata.
**Tech Stack:** Tauri, Rust, reqwest, lofty, React, TypeScript.
**Spec:** docs/superpowers/specs/2026-12-23-source-workspace.md

## Global Constraints
- Original files only; honor download availability and access restrictions.
- Never route user metadata into a provider without explicit action; no new legacy provider download methods.
- No overwrites; temporary benchmark files disappear automatically.
- 1, 4 and 8 concurrency; max 8 distinct selected tracks for benchmarks, 100 for downloads; stop new work after rate limit.

## Tasks
- [ ] Lock provider eligibility, exact-match and format behavior with tests; add official Audius and Jamendo search.
- [ ] Implement original-file save and shared bounded benchmark, including rate-limit and failed-transfer accounting.
- [ ] Add Sources page with provider/format choice, track-level inputs, select/download/test controls, Spotify metadata handoff and explicit missing state.
- [ ] Run frontend tests, build, native Windows CI and existing browser smoke; review then publish signed release.
