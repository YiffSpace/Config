# @yiffy/config

Typed config read from environment variables, or from files for Docker secrets. It's the JS version of the [yiffspace-config](https://github.com/YiffSpace/Gem/tree/master/packages/yiffspace-config) gem, and works in Node and Bun.

## Installation

```bash
pnpm add @yiffy/config
```

## Usage

```ts
import ConfigBuilder from "@yiffy/config";

const Config = new ConfigBuilder("MAIDBOYE")
    .config("discordToken", { required: true })
    .config("apiPort", { type: "integer", default: 8080 })
    .config("developers", { type: "array", default: [] })
    .config("apiURL", { default: c => `http://localhost:${c.apiPort}` })
    .subconfig("db", db => db
        .config("url", { required: true })
        .config("poolSize", { type: "integer", default: 4 }));

Config.onUnusedEnv(name => console.warn(`Unused config variable: ${name}`));
Config.ensureRequiredSet();

Config.apiPort; // number, from MAIDBOYE_API_PORT
Config.db.url; // string, from MAIDBOYE_DB_URL
```

Options are read every time they're used, so nothing is cached. Names are camelCase or snake_case, and are read from `<PREFIX>_<NAME>`: `apiPort` and `api_port` both read `MAIDBOYE_API_PORT`, and `clientID` reads `MAIDBOYE_CLIENT_ID`. `config.envKey("apiPort")` gives the variable name.

When `<PREFIX>_<NAME>` is unset, the file at `<PREFIX>_<NAME>_FILE` is read instead, with its trailing newline removed. That makes `MAIDBOYE_DISCORD_TOKEN_FILE=/run/secrets/discord_token` work.

Blank values count as unset. An unset option without a default throws a `ConfigNotSetError` when it's read.

### Settings

| Setting | Default | |
|---|---|---|
| `type` | `"string"` | `"string"`, `"boolean"`, `"integer"`, `"number"` or `"array"` |
| `default` | *(none)* | Used when unset. A function is called each time the option is read, with `(config, root)`: the config it's in, and the top level config. Both have the options defined before it |
| `revive` | | `(value: string) => T`, used instead of `type`. Errors it throws become a `ConfigError` naming the variable |
| `required` | `false` | Listed by `ensureRequiredSet` when unset or blank |
| `env` | `true` | Off means it's never read from the environment, and only gives back its default |
| `file` | `true` | Off means `<KEY>_FILE` isn't read |
| `blank` | `false` | Gives back blank values instead of treating them as unset |

Booleans are false for `false`, `f`, `no`, `n`, `off` and `0` (any case), and true for anything else. Integers and numbers throw a `ConfigError` when they aren't one. Arrays are split on commas, with spaces and empty entries removed.

### Subconfigs

`subconfig(name, build)` groups options under `<PREFIX>_<NAME>_`, and can be nested. Using the same name again adds to the same group. The group is a builder itself, so `Config.db.present("url")` and `Config.db.envKey("url")` work.

Defaults in a subconfig get the top level config as their second argument, for options outside the group:

```ts
const Config = new ConfigBuilder("MAIDBOYE")
    .config("development", { type: "boolean", default: false })
    .subconfig("api", api => api
        .config("port", { type: "integer", default: 8080 })
        .config("url", { default: (api, root) => root.development ? `http://localhost:${api.port}` : "https://api.maid.gay" }));
```

### Checking the config

- `ensureRequiredSet()` throws a `ConfigError` that lists every required option that's unset or blank, and every variable that's set but can't be read (like `MAIDBOYE_API_PORT=abc`). Defaults aren't run to check them. It runs the `onUnusedEnv` handler first.
- `unusedEnv()` lists `<PREFIX>_` variables that no option reads, like typos or options that were removed.
- `onUnusedEnv((name, value) => ...)` sets a handler that `checkUnusedEnv()` and `ensureRequiredSet()` call for each of those.
- `present(...names)` is whether every option given is set and not blank. `false` isn't blank.

### Other methods

- `remove(name)` removes an option. Defining an option again replaces it.
- `clone(prefix)` copies the options to a builder with another prefix.
- `new ConfigBuilder(prefix, { env })` reads from an object other than `process.env`, which is handy in tests.

Options aren't enumerable, so logging or serializing the config doesn't read (or print) every value. Option names can't be the same as a builder method, like `present` or `prefix`, or anything on `Object.prototype`. Using one is a type error, and throws a `ConfigError`.

## Differences from the gem

- Options are properties, not methods. An option that takes arguments is a function from its default, like `config("visibleTo", { env: false, default: () => (user: User) => ... })`.
- There's no `Builder["PREFIX"]` registry: export the config from a module instead. `clone` stands in for subclassing.
- There's no `symbol` type. Use `revive` to give back a union of strings.
- Integers and numbers throw on bad values, where `to_i` gave back `0`.
- Arrays drop empty entries.
- `false` isn't blank, so a required boolean set to `false` counts as set.
- `ensureRequiredSet` also reports set variables that can't be revived.

## License

MIT
