## 0.0.2

- **Breaking:** `key(name)` is now `envKey(name)`, so options can be called `key`.
- Reserved option names, like `present` or `toString`, are a type error now, not only a runtime one.
- Errors thrown by `revive` are wrapped in a `ConfigError` that names the variable, like `MAIDBOYE_WEBHOOK: not a url`, with the original as its `cause`.
- Defaults get the top level config as a second argument, so defaults in subconfigs can use options outside them. Clones get their own top level config.

## 0.0.1

- Initial release, a port of the yiffspace-config gem's `YiffSpace::Config::Builder`.
