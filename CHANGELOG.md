# Changelog

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Ordered model preference list in `~/.pi/agent/auto-title.json` (`{"models": ["provider/model", ...]}`), read on every request so no restart is needed.
- Fallback: when a model fails, returns an incomplete response, or returns no usable title, the next candidate is tried (preferred models, then cheapest available; at least three attempts) within the same 30-second deadline.

### Changed

- Automatic naming now warns once when it fails or times out instead of failing silently.
- `PI_AUTO_TITLE_MODEL` accepts model ids containing slashes (e.g. `opengateway/deepseek/deepseek-v4.1-flash-eco`) and falls back to the other candidates instead of being the only model tried.

## [1.0.1] - 2026-07-21

### Changed

- Suppression des marqueurs ANSI de couleur dans la notification de nom de session.

## [1.0.0] - 2026-07-21

### Added

- MIT license file.
- npm version and license badges in README.

## [0.1.0] - 2026-07-21

### Added

- Extension that automatically names a Pi session from its first user prompt.
- Automatic selection of the cheapest available model.
- Non-blocking title generation (fire-and-forget).
- Language-aware titling: the title is generated in the same language as the prompt.
- Customizable extra guidance via `PI_AUTO_TITLE_PROMPT` environment variable.
- Notification on rename with title, model name, and elapsed time.
- Notification on rename showing title, model name, and duration.
