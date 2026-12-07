import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import ConfigBuilder, { ConfigError, ConfigNotSetError, envName, type Env } from "../lib/index.ts";

const dir = mkdtempSync(join(tmpdir(), "yiffy-config-"));
after(() => {
    rmSync(dir, { recursive: true, force: true });
});
function secret(name: string, contents: string): string {
    const path = join(dir, name);
    writeFileSync(path, contents);
    return path;
}

const build = (env: Env): ConfigBuilder => new ConfigBuilder("TEST", { env });

void describe("envName", () => {
    void it("converts names to variable names", () => {
        assert.equal(envName("apiPort"), "API_PORT");
        assert.equal(envName("api_port"), "API_PORT");
        assert.equal(envName("clientID"), "CLIENT_ID");
        assert.equal(envName("myURLPrefix"), "MY_URL_PREFIX");
        assert.equal(envName("e621Key"), "E621_KEY");
    });
});

void describe("reading", () => {
    void it("reads strings from <PREFIX>_<NAME>", () => {
        const config = build({ TEST_API_URL: "https://maid.gay" }).config("apiURL");
        assert.equal(config.apiURL, "https://maid.gay");
        assert.equal(config.envKey("apiURL"), "TEST_API_URL");
    });

    void it("throws ConfigNotSetError for unset options without a default", () => {
        const config = build({}).config("token");
        assert.throws(() => config.token, ConfigNotSetError);
    });

    void it("uses the default when unset, and calls functions with the config", () => {
        const config = build({ TEST_DOMAIN: "maid.gay" })
            .config("domain", { default: "localhost" })
            .config("url", { default: c => `https://${c.domain}` })
            .config("missing", { default: null });
        assert.equal(config.url, "https://maid.gay");
        assert.equal(config.missing, null);
    });

    void it("treats blank values as unset unless blank is on", () => {
        const config = build({ TEST_A: "  ", TEST_B: "" })
            .config("a", { default: "default" })
            .config("b", { blank: true });
        assert.equal(config.a, "default");
        assert.equal(config.b, "");
    });

    void it("reads values live", () => {
        const env: Env = { TEST_NAME: "one" };
        const config = build(env).config("name");
        env.TEST_NAME = "two";
        assert.equal(config.name, "two");
    });

    void it("hides options from enumeration", () => {
        const config = build({ TEST_TOKEN: "secret" }).config("token");
        assert.equal(JSON.stringify(config).includes("secret"), false);
    });
});

void describe("types", () => {
    void it("revives booleans", () => {
        for (const value of ["false", "F", "no", "n", "OFF", "0"]) {
            assert.equal(build({ TEST_FLAG: value }).config("flag", { type: "boolean" }).flag, false, value);
        }
        for (const value of ["true", "yes", "1", "anything"]) {
            assert.equal(build({ TEST_FLAG: value }).config("flag", { type: "boolean" }).flag, true, value);
        }
    });

    void it("revives integers, and throws on anything else", () => {
        assert.equal(build({ TEST_PORT: " 8080 " }).config("port", { type: "integer" }).port, 8080);
        assert.equal(build({ TEST_PORT: "-3" }).config("port", { type: "integer" }).port, -3);
        assert.throws(() => build({ TEST_PORT: "80abc" }).config("port", { type: "integer" }).port, /TEST_PORT isn't an integer/);
        assert.throws(() => build({ TEST_PORT: "1.5" }).config("port", { type: "integer" }).port, ConfigError);
    });

    void it("revives numbers", () => {
        assert.equal(build({ TEST_RATE: "1.5" }).config("rate", { type: "number" }).rate, 1.5);
        assert.throws(() => build({ TEST_RATE: "fast" }).config("rate", { type: "number" }).rate, ConfigError);
    });

    void it("revives comma separated arrays, without empty entries", () => {
        const config = build({ TEST_IDS: " 1, 2 ,3,,4, " }).config("ids", { type: "array", default: [] });
        assert.deepEqual(config.ids, ["1", "2", "3", "4"]);
    });

    void it("uses revive over type", () => {
        const config = build({ TEST_MODE: "beta" }).config("mode", { revive: v => v as "beta" | "prod" });
        const mode: "beta" | "prod" = config.mode;
        assert.equal(mode, "beta");
    });

    void it("names the variable when revive throws", () => {
        const config = build({ TEST_HOOK: "nope" }).config("hook", { revive: (v): URL => {
            if (!URL.canParse(v)) throw new Error(`not a url: ${v}`);
            return new URL(v);
        } });
        assert.throws(() => config.hook, (err: Error) => {
            assert.ok(err instanceof ConfigError);
            assert.equal(err.message, "TEST_HOOK: not a url: nope");
            assert.ok(err.cause instanceof Error);
            return true;
        });
        assert.throws(() => { config.ensureRequiredSet(); }, /TEST_HOOK: not a url: nope/);
    });
});

void describe("files", () => {
    void it("reads <KEY>_FILE when <KEY> is unset, without the trailing newline", () => {
        const config = build({ TEST_TOKEN_FILE: secret("token", "from-file\n") }).config("token");
        assert.equal(config.token, "from-file");
    });

    void it("only removes one trailing newline", () => {
        const config = build({ TEST_TOKEN_FILE: secret("crlf", "a\r\n\r\n") }).config("token");
        assert.equal(config.token, "a\r\n");
    });

    void it("prefers <KEY> over <KEY>_FILE", () => {
        const config = build({ TEST_TOKEN: "from-env", TEST_TOKEN_FILE: secret("ignored", "from-file") }).config("token");
        assert.equal(config.token, "from-env");
    });

    void it("revives file contents", () => {
        const config = build({ TEST_PORT_FILE: secret("port", "3000\n") }).config("port", { type: "integer" });
        assert.equal(config.port, 3000);
    });

    void it("ignores files with file: false", () => {
        const config = build({ TEST_TOKEN_FILE: secret("off", "x") }).config("token", { file: false, default: null });
        assert.equal(config.token, null);
    });

    void it("says which file it couldn't read", () => {
        const config = build({ TEST_TOKEN_FILE: join(dir, "nope") }).config("token");
        assert.throws(() => config.token, /Couldn't read TEST_TOKEN_FILE/);
    });
});

void describe("env: false", () => {
    void it("never reads the environment", () => {
        const config = build({ TEST_FILTER: "ignored" })
            .config("filter", { env: false, default: () => (ids: Array<number>): Array<number> => ids.filter(id => id > 1) });
        assert.deepEqual(config.filter([1, 2, 3]), [2, 3]);
    });
});

void describe("subconfig", () => {
    void it("reads options from <PREFIX>_<NAME>_<OPTION>", () => {
        const config = build({ TEST_DB_URL: "postgres://", TEST_DB_POOL_MAX: "4" })
            .subconfig("db", db => db
                .config("url")
                .subconfig("pool", pool => pool.config("max", { type: "integer" })));
        assert.equal(config.db.url, "postgres://");
        assert.equal(config.db.pool.max, 4);
        assert.equal(config.db.envKey("url"), "TEST_DB_URL");
    });

    void it("adds to the same group when used again", () => {
        const config = build({ TEST_DB_URL: "a", TEST_DB_SSL: "true" })
            .subconfig("db", db => db.config("url"))
            .subconfig("db", db => db.config("ssl", { type: "boolean" }));
        const url: string = config.db.url;
        assert.equal(url, "a");
        assert.equal(config.db.ssl, true);
    });
});

void describe("names", () => {
    void it("allows key as an option name", () => {
        const config = build({ TEST_ENCRYPTION_KEY: "secret" }).subconfig("encryption", e => e.config("key"));
        assert.equal(config.encryption.key, "secret");
    });
});

void describe("changing options", () => {
    void it("replaces an option defined again", () => {
        const config = build({ TEST_PORT: "1" }).config("port").config("port", { type: "integer" });
        assert.equal(config.port, 1);
    });

    void it("removes options", () => {
        const config = build({ TEST_A: "a" }).config("a").remove("a");
        assert.equal("a" in config, false);
        assert.deepEqual(config.unusedEnv(), ["TEST_A"]);
    });

    void it("refuses reserved and invalid names", () => {
        // @ts-expect-error reserved names are a type error too
        assert.throws(() => build({}).config("present"), /reserved: present/);
        // @ts-expect-error reserved subconfig name
        assert.throws(() => build({}).subconfig("prefix", sub => sub), /reserved: prefix/);
        // @ts-expect-error from Object.prototype
        assert.throws(() => build({}).config("toString"), /reserved: toString/);
        assert.throws(() => build({}).config("1abc"), /Invalid option name/);
    });

    void it("clones to another prefix", () => {
        const env: Env = { TEST_NAME: "test", OTHER_NAME: "other", OTHER_DB_URL: "url" };
        const base = build(env).config("name").subconfig("db", db => db.config("url", { default: null }));
        const other = base.clone("OTHER");
        assert.equal(base.name, "test");
        assert.equal(other.name, "other");
        assert.equal(base.db.url, null);
        assert.equal(other.db.url, "url");
    });
});

void describe("present", () => {
    void it("checks that every option is set and not blank", () => {
        const config = build({ TEST_A: "a" })
            .config("a")
            .config("b", { default: null })
            .config("c", { type: "array", default: [] })
            .config("d", { type: "boolean", default: false })
            .config("e");
        assert.equal(config.present("a"), true);
        assert.equal(config.present("a", "b"), false);
        assert.equal(config.present("c"), false);
        assert.equal(config.present("d"), true);
        assert.equal(config.present("e"), false);
    });
});

void describe("unused variables", () => {
    void it("lists <PREFIX>_ variables no option reads", () => {
        const config = build({ TEST_A: "", TEST_A_FILE: "", TEST_TYPO: "", TEST_DB_URL: "", TEST_DB_OLD: "", TEST_OFF: "", OTHER: "" })
            .config("a")
            .config("off", { env: false, default: null })
            .subconfig("db", db => db.config("url"));
        assert.deepEqual(config.unusedEnv(), ["TEST_DB_OLD", "TEST_OFF", "TEST_TYPO"]);
    });

    void it("calls the handler with each one", () => {
        const seen: Array<[string, string]> = [];
        const config = build({ TEST_TYPO: "x" }).onUnusedEnv((name, value) => {
            seen.push([name, value]);
        });
        config.checkUnusedEnv();
        assert.deepEqual(seen, [["TEST_TYPO", "x"]]);
    });
});

void describe("root", () => {
    void it("passes the top level config to defaults in subconfigs", () => {
        const config = build({ TEST_DEVELOPMENT: "false", TEST_API_PORT: "9000" })
            .config("development", { type: "boolean", default: true })
            .subconfig("api", api => api
                .config("port", { type: "integer", default: 8080 })
                .config("url", { default: (c, root) => root.development ? `http://localhost:${c.port}` : "https://example.com" })
                .subconfig("docs", docs => docs.config("url", { default: (_, root) => root.development ? "local" : "remote" })));
        assert.equal(config.api.url, "https://example.com");
        assert.equal(config.api.docs.url, "remote");
    });

    void it("passes the config itself at the top level", () => {
        const config = build({}).config("a", { default: "a" }).config("b", { default: (c, root) => `${c.a}${root.a}` });
        assert.equal(config.b, "aa");
    });

    void it("points clones at the new top level config", () => {
        const env: Env = { TEST_NAME: "test", OTHER_NAME: "other" };
        const base = build(env).config("name").subconfig("sub", sub => sub.config("name", { default: (_, root) => root.name }));
        assert.equal(base.clone("OTHER").sub.name, "other");
        assert.equal(base.sub.name, "test");
    });
});

void describe("ensureRequiredSet", () => {
    void it("passes when everything required is set", () => {
        build({ TEST_TOKEN: "x" }).config("token", { required: true }).ensureRequiredSet();
    });

    void it("lists every missing and invalid option", () => {
        const config = build({ TEST_PORT: "abc", TEST_NAME: " " })
            .config("token", { required: true })
            .config("name", { required: true, default: null })
            .config("port", { type: "integer", default: 8080 })
            .config("unchecked", { default: (): never => {
                throw new Error("defaults aren't run");
            } })
            .subconfig("db", db => db.config("url", { required: true }));
        assert.throws(() => { config.ensureRequiredSet(); }, (err: Error) => {
            assert.equal(err.message, [
                "Invalid configuration:",
                "  TEST_TOKEN is required",
                "  TEST_NAME is required",
                "  TEST_PORT isn't an integer: abc",
                "  TEST_DB_URL is required",
            ].join("\n"));
            return true;
        });
    });

    void it("runs the unused variable handler first", () => {
        const seen: Array<string> = [];
        build({ TEST_TYPO: "" }).onUnusedEnv((name) => {
            seen.push(name);
        }).ensureRequiredSet();
        assert.deepEqual(seen, ["TEST_TYPO"]);
    });

    void it("doesn't count false as missing", () => {
        build({ TEST_FLAG: "false" }).config("flag", { type: "boolean", required: true }).ensureRequiredSet();
    });
});
