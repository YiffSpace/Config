import { readFileSync } from "node:fs";

export type Env = Record<string, string | undefined>;

export type OptionType = "string" | "boolean" | "integer" | "number" | "array";

interface Revived {
    array: Array<string>;
    boolean: boolean;
    integer: number;
    number: number;
    string: string;
}

type Simplify<T> = { [K in keyof T]: T[K] };
type With<T, N extends string, V> = Simplify<Omit<T, N> & Record<N, V>>;
// lets the options be read back out of a type, since inferring them from Config<T> picks up the class too
declare const OPTIONS: unique symbol;
type ExistingSubconfig<T, N extends string> = N extends keyof T ? T[N] extends { readonly [OPTIONS]: infer S extends object } ? S : object : object;
// the top level config, which is the config itself at the top level
type RootOf<Self, Root> = Root extends null ? Self : Root;
type ObjectKey = "constructor" | "hasOwnProperty" | "isPrototypeOf" | "propertyIsEnumerable" | "toLocaleString" | "toString" | "valueOf";
/** Names options can't have, since the builder uses them */
export type ReservedName = Exclude<keyof ConfigBuilder, symbol> | ObjectKey;
// never for reserved names, so using one is a type error
type ValidName<N extends string> = N extends ReservedName ? never : unknown;

/** A builder with its options on it, like `config.port` */
export type Config<T extends object = object, Root extends object | null = null> = ConfigBuilder<T, Root> & Readonly<T>;

export interface OptionSettings<C, Root, K extends OptionType, R, D, E extends boolean> {
    /** Used when the variable is blank, instead of treating it as unset */
    blank?: boolean;
    /**
     * Used when the variable isn't set. A function is called each time the option is read, with the config it's in,
     * and the top level config (the same one, outside of subconfigs)
     */
    default?: D | ((config: C, root: Root) => D);
    /** Read from the environment. Off means the option only ever has its default */
    env?: E;
    /** Read from the file at `<KEY>_FILE` when `<KEY>` isn't set */
    file?: boolean;
    /** Listed by `ensureRequiredSet` when it's unset or blank */
    required?: boolean;
    /** Turns the raw value into what the option gives back, instead of `type` */
    revive?: (value: string) => R;
    type?: K;
}

export interface ConfigBuilderOptions {
    /** Where values come from, process.env by default */
    env?: Env;
}

export class ConfigError extends Error {
    override name = "ConfigError";
}

export class ConfigNotSetError extends ConfigError {
    key: string;
    override name = "ConfigNotSetError";
    option: string;
    constructor(option: string, key: string) {
        super(`Config option ${option} is not set (${key})`);
        this.option = option;
        this.key = key;
    }
}

interface Option {
    blank: boolean;
    default?: unknown;
    env: boolean;
    file: boolean;
    hasDefault: boolean;
    key: string;
    name: string;
    required: boolean;
    revive?: (value: string) => unknown;
    type: OptionType;
}

const FALSE = /^(?:false|f|no|n|off|0)$/i;
const INTEGER = /^[+-]?\d+$/;

const revivers: Record<OptionType, (value: string, key: string) => unknown> = {
    string: value => value,
    boolean: value => !FALSE.test(value),
    integer: (value, key) => {
        if (!INTEGER.test(value.trim())) throw new ConfigError(`${key} isn't an integer: ${value}`);
        return Number.parseInt(value, 10);
    },
    number: (value, key) => {
        const num = Number(value);
        if (value.trim() === "" || Number.isNaN(num)) throw new ConfigError(`${key} isn't a number: ${value}`);
        return num;
    },
    array: value => value.split(",").map(v => v.trim()).filter(v => v !== ""),
};

/** apiPort, api_port, and API_PORT are all API_PORT */
export function envName(name: string): string {
    return name.replaceAll(/([a-z\d])([A-Z])/g, "$1_$2").replaceAll(/([A-Z]+)([A-Z][a-z])/g, "$1_$2").toUpperCase();
}

/** Unset, blank strings and empty arrays. false isn't blank */
export function isBlank(value: unknown): boolean {
    return value === null || value === undefined || (typeof value === "string" && value.trim() === "") || (Array.isArray(value) && value.length === 0);
}

export default class ConfigBuilder<T extends object = object, Root extends object | null = null> {
    #env: Env;
    #onUnusedEnv: ((name: string, value: string) => void) | null = null;
    #options = new Map<string, Option>();
    #root: ConfigBuilder | null = null;
    #subconfigs = new Map<string, ConfigBuilder>();
    declare readonly [OPTIONS]: T;
    readonly prefix: string;
    constructor(prefix: string, { env = process.env }: ConfigBuilderOptions = {}) {
        this.prefix = prefix;
        this.#env = env;
    }

    #attach(name: string, sub: ConfigBuilder): void {
        this.#checkName(name);
        this.#options.delete(name);
        this.#subconfigs.set(name, sub);
        Object.defineProperty(this, name, { configurable: true, enumerable: false, value: sub, writable: false });
    }

    #checkName(name: string): void {
        if (!/^[A-Za-z]\w*$/.test(name)) throw new ConfigError(`Invalid option name: ${name}`);
        if (name in this && !this.#options.has(name) && !this.#subconfigs.has(name)) throw new ConfigError(`Option name is reserved: ${name}`);
    }

    // subconfigs keep pointing at the top level config they're copied under
    #copy(prefix: string, root: ConfigBuilder | null): ConfigBuilder {
        const copy = new ConfigBuilder(prefix, { env: this.#env });
        copy.#onUnusedEnv = this.#onUnusedEnv;
        copy.#root = root;
        for (const option of this.#options.values()) {
            copy.#define({ ...option, key: copy.envKey(option.name) });
        }
        for (const [name, sub] of this.#subconfigs) {
            copy.#attach(name, sub.#copy(copy.envKey(name), root ?? copy));
        }
        return copy;
    }

    #define(option: Option): void {
        this.#checkName(option.name);
        this.#subconfigs.delete(option.name);
        this.#options.set(option.name, option);
        // not enumerable, so logging or serializing the config doesn't read every value (and secret)
        Object.defineProperty(this, option.name, { configurable: true, enumerable: false, get: () => this.#read(option) });
    }

    #knownKeys(): Set<string> {
        const known = new Set<string>();
        for (const option of this.#options.values()) {
            if (!option.env) continue;
            known.add(option.key);
            if (option.file) known.add(`${option.key}_FILE`);
        }
        for (const sub of this.#subconfigs.values()) {
            for (const key of sub.#knownKeys()) known.add(key);
        }
        return known;
    }

    #problems(): Array<string> {
        const problems: Array<string> = [];
        for (const option of this.#options.values()) {
            // only set variables are read, so defaults aren't run just to check them
            const set = this.#raw(option) !== undefined;
            if (!set && !option.required) continue;
            try {
                if (option.required && isBlank(this.#read(option))) problems.push(`${option.key} is required`);
                else if (set) this.#read(option);
            } catch (err) {
                problems.push(err instanceof ConfigNotSetError ? `${err.key} is required` : err instanceof Error ? err.message : String(err));
            }
        }
        for (const sub of this.#subconfigs.values()) {
            problems.push(...sub.#problems());
        }
        return problems;
    }

    // <KEY> wins over <KEY>_FILE, which is read with its trailing newline removed
    #raw(option: Option): string | undefined {
        if (!option.env) return undefined;
        const value = this.#env[option.key];
        if (value !== undefined || !option.file) return value;
        const path = this.#env[`${option.key}_FILE`];
        if (path === undefined || path.trim() === "") return undefined;
        try {
            return readFileSync(path, "utf8").replace(/\r?\n$|\r$/, "");
        } catch (err) {
            throw new ConfigError(`Couldn't read ${option.key}_FILE (${path}): ${err instanceof Error ? err.message : String(err)}`, { cause: err });
        }
    }

    #read(option: Option): unknown {
        let value = this.#raw(option);
        if (value !== undefined && !option.blank && value.trim() === "") value = undefined;
        if (value === undefined) {
            if (!option.hasDefault) throw new ConfigNotSetError(option.name, option.key);
            return typeof option.default === "function" ? (option.default as (config: unknown, root: unknown) => unknown)(this, this.#root ?? this) : option.default;
        }
        if (option.revive === undefined) return revivers[option.type](value, option.key);
        try {
            return option.revive(value);
        } catch (err) {
            throw new ConfigError(`${option.key}: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
        }
    }

    checkUnusedEnv(): void {
        if (this.#onUnusedEnv === null) return;
        for (const name of this.unusedEnv()) {
            this.#onUnusedEnv(name, this.#env[name] ?? "");
        }
    }

    /** Copies the options to a new builder, for another prefix */
    clone(prefix = this.prefix): Config<T, Root> {
        return this.#copy(prefix, this.#root) as Config<T, Root>;
    }

    /** Adds an option read from `<PREFIX>_<NAME>`. Adding one that exists replaces it */
    config<N extends string, K extends OptionType = "string", R = Revived[K], D = never, E extends boolean = true>(name: N & ValidName<N>, settings: OptionSettings<Config<T, Root>, RootOf<Config<T, Root>, Root>, K, R, D, E> = {}): Config<With<T, N, E extends false ? D : R | D>, Root> {
        this.#define({
            name,
            key: this.envKey(name),
            type: settings.type ?? "string",
            revive: settings.revive,
            default: settings.default,
            hasDefault: "default" in settings,
            required: settings.required ?? false,
            env: settings.env ?? true,
            // there's nothing to read the file for without env
            file: (settings.env ?? true) && (settings.file ?? true),
            blank: settings.blank ?? false,
        });
        return this as never;
    }

    /** Runs the unused variable handler, then throws if any required option is unset, or any set variable can't be read */
    ensureRequiredSet(): void {
        this.checkUnusedEnv();
        const problems = this.#problems();
        if (problems.length !== 0) throw new ConfigError(`Invalid configuration:\n${problems.map(p => `  ${p}`).join("\n")}`);
    }

    /** The variable an option is read from */
    envKey(name: string): string {
        return `${this.prefix}_${envName(name)}`;
    }

    /** Called with each unused variable by `checkUnusedEnv` and `ensureRequiredSet` */
    onUnusedEnv(handler: (name: string, value: string) => void): this {
        this.#onUnusedEnv = handler;
        return this;
    }

    /** Whether every option given is set to something that isn't blank */
    present(...names: Array<keyof T & string>): boolean {
        return names.every((name) => {
            try {
                return !isBlank(this[name as keyof this]);
            } catch (err) {
                if (err instanceof ConfigNotSetError) return false;
                throw err;
            }
        });
    }

    remove<N extends keyof T & string>(name: N): Config<Simplify<Omit<T, N>>, Root> {
        this.#options.delete(name);
        this.#subconfigs.delete(name);
        Reflect.deleteProperty(this, name);
        return this as never;
    }

    /** A group of options read from `<PREFIX>_<NAME>_<OPTION>`. Using a name again adds to the same group */
    subconfig<N extends string, S extends object>(name: N & ValidName<N>, build: (sub: Config<ExistingSubconfig<T, N>, RootOf<Config<T, Root>, Root>>) => { readonly [OPTIONS]: S }): Config<With<T, N, Config<S, RootOf<Config<T, Root>, Root>>>, Root> {
        let sub = this.#subconfigs.get(name);
        if (sub === undefined) {
            sub = new ConfigBuilder(this.envKey(name), { env: this.#env });
            sub.#root = this.#root ?? this;
            this.#attach(name, sub);
        }
        build(sub as never);
        return this as never;
    }

    /** `<PREFIX>_` variables that no option reads, like typos or removed options. Ones for `env: false` options are included, since they're ignored */
    unusedEnv(): Array<string> {
        const known = this.#knownKeys();
        return Object.keys(this.#env).filter(key => key.startsWith(`${this.prefix}_`) && !known.has(key)).sort();
    }
}

export { ConfigBuilder };
