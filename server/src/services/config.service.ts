import fs from "fs/promises";
import { createHash } from "crypto";
import path from "path";
import { RamenModel } from "@ramen-suite/core";
import { IMisoConfig } from "../models/IMisoConfig.js";
import AppError from "../errors/app.error.js";
import ConfigInvalidError from "../errors/configInvalid.error.js";
import InternalServerError from "../errors/server.error.js";
import UpstreamError from "../errors/upstream.error.js";
import { CONFIG_DIR } from "../constants.js";
import { isValidHttpUrl } from "../utils/url.js";
import { env } from "../env.js";
import { collectConfigWarnings, createModelContext } from "../utils/modelHelper.js";
import { ModelContext } from "../models/types.js";
import logger from "../logger.js";
import { checkConfigSettings } from "../schemas/configBlocks.schema.js";
import type { ConfigFinding } from "../models/types.js";

/**
 * The version of the config: `mtime:<ms>:size:<bytes>` of a local file, `etag:<ETag>` of a remote one, or
 * `sha256:<hash>` of its content if the remote server sends no `ETag`.
 */
type Version = `mtime:${number}:size:${number}` | `etag:${string}` | `sha256:${string}`;

/** A built config, by the version of the config it was built from */
interface ConfigCacheEntry {
  version: Version;
  /** The model context, or the error of an unusable config */
  result: { context: ModelContext } | { error: AppError };
}

/** The current version of the config, and how to get its content if it has to be built */
interface ConfigSnapshot {
  version: Version;
  /** Reads the content (a remote config already fetched to find its version is returned as is) */
  read: () => Promise<string>;
}

/**
 * Loads the Miso config from `GUIDELINES_URL` and caches its model context until the config changes. Used statically,
 * since there is one config per process. The cached context is shared, so code must never change it.
 */
export default class ConfigService {
  /** The last built config */
  private static cache: ConfigCacheEntry | null = null;

  /**
   * Retrieves the Miso config as stored. Used to serve it to the client.
   *
   * @throws {AppError} If the config can not be loaded or is invalid, see {@linkcode ConfigService.load}.
   * @return {Promise<IMisoConfig>} The Miso config.
   */
  public static async getConfig(): Promise<IMisoConfig> {
    return (await ConfigService.load()).config;
  }

  /**
   * Retrieves the model of the Miso config and its settings, for the model lookups.
   * Fetched once per request and passed on, since a batch of nodes is checked against it before saving.
   *
   * @throws {AppError} If the config can not be loaded or is invalid, see {@linkcode ConfigService.load}.
   * @return {Promise<ModelContext>} The model context.
   */
  public static async getModelContext(): Promise<ModelContext> {
    return ConfigService.load();
  }

  /**
   * Returns the model context of the Miso config at `GUIDELINES_URL` (a remote location or a file in the config
   * directory). Built once per version of the config and cached (see the class documentation).
   *
   * @throws {UpstreamError} If the remote config can not be fetched.
   * @throws {InternalServerError} If the local config can not be read or is no JSON (`config-unavailable`).
   * @throws {ConfigInvalidError} If the config has problems, with all findings.
   * @return {Promise<ModelContext>} The model context of the current config.
   */
  private static async load(): Promise<ModelContext> {
    const url: string = env.GUIDELINES_URL;
    const snapshot: ConfigSnapshot = isValidHttpUrl(url)
      ? await ConfigService.snapshotRemote(url)
      : await ConfigService.snapshotLocal(path.join(CONFIG_DIR, url));
    const { cache } = ConfigService;

    const entry: ConfigCacheEntry = cache?.version === snapshot.version ? cache : await ConfigService.build(snapshot);

    if ("error" in entry.result) {
      throw entry.result.error;
    }

    return entry.result.context;
  }

  /**
   * Reads, parses and prepares a version of the config and caches the result. An invalid config is cached with its
   * error; a failure to read it is thrown without caching.
   *
   * @param {ConfigSnapshot} snapshot - The version to build.
   * @throws {AppError} If the config can not be read.
   * @returns {Promise<ConfigCacheEntry>} The new cache entry.
   */
  private static async build(snapshot: ConfigSnapshot): Promise<ConfigCacheEntry> {
    const content: string = await snapshot.read();
    let result: ConfigCacheEntry["result"];

    try {
      result = { context: ConfigService.validate(ConfigService.parse(content)) };
    } catch (error: unknown) {
      result = {
        error:
          error instanceof AppError
            ? error
            : new InternalServerError("The config could not be prepared.", { code: "config-unavailable", cause: error }),
      };
    }

    ConfigService.cache = { version: snapshot.version, result };

    return ConfigService.cache;
  }

  /**
   * The version of a local config: its modification time and size.
   *
   * @param {string} filePath - Path of the config file.
   * @throws {InternalServerError} If the file can not be accessed (`config-unavailable`).
   * @returns {Promise<ConfigSnapshot>} The version, and how to read the file.
   */
  private static async snapshotLocal(filePath: string): Promise<ConfigSnapshot> {
    const unreadable = (error: unknown): InternalServerError =>
      new InternalServerError("The config file could not be read.", { code: "config-unavailable", cause: error });
    const read = async (): Promise<string> => {
      try {
        return await fs.readFile(filePath, "utf-8");
      } catch (error: unknown) {
        throw unreadable(error);
      }
    };

    try {
      const stats = await fs.stat(filePath);

      return { version: `mtime:${stats.mtimeMs}:size:${stats.size}`, read };
    } catch (error: unknown) {
      throw unreadable(error);
    }
  }

  /**
   * The version of a remote config: a conditional request with the `ETag` of the cached version. Unchanged (`304`),
   * the cached version is returned; changed, or without an `ETag`, the fetched content comes with the snapshot.
   *
   * @param {string} url - The config URL.
   * @throws {UpstreamError} If the config can not be fetched.
   * @returns {Promise<ConfigSnapshot>} The version, and the content if it was fetched.
   */
  private static async snapshotRemote(url: string): Promise<ConfigSnapshot> {
    const { cache } = ConfigService;
    const cachedEtag: string | undefined = cache?.version.startsWith("etag:") ? cache.version.slice("etag:".length) : undefined;
    let response: Response;
    let content: string;

    try {
      response = await fetch(url, { headers: cachedEtag ? { "If-None-Match": cachedEtag } : {} });

      if (response.status === 304 && cache) {
        const version: Version = cache.version;

        return {
          version,
          read: () =>
            Promise.reject(
              new InternalServerError(`Config version ${version} is cached, but not its content`, {
                code: "config-unavailable",
              }),
            ),
        };
      }

      content = await response.text();
    } catch (error: unknown) {
      throw new UpstreamError("The config could not be fetched from its remote url.", { cause: error });
    }

    if (!response.ok) {
      throw new UpstreamError(`The config could not be fetched from its remote url (HTTP ${response.status}).`);
    }

    const etag: string | null = response.headers.get("ETag");
    const version: Version = etag ? `etag:${etag}` : `sha256:${createHash("sha256").update(content).digest("hex")}`;

    return { version, read: () => Promise.resolve(content) };
  }

  /**
   * Parses the content of the config.
   *
   * @param {string} content - The content as read.
   * @throws {InternalServerError} If the content is no valid JSON (`config-unavailable`).
   * @returns {unknown} The parsed JSON.
   */
  private static parse(content: string): unknown {
    try {
      return JSON.parse(content);
    } catch (error: unknown) {
      throw new InternalServerError("The config is no valid JSON.", { code: "config-unavailable", cause: error });
    }
  }

  /**
   * Checks that the data is a Miso config with a valid model and valid settings (`elements`, mappings, their refs),
   * creates its model context and logs the warnings of the checks and the problems the name lookups can't handle.
   * Only `$schema`, `id` and `model` are required; missing sections are filled with their defaults (see
   * {@linkcode withDefaults}).
   *
   * @param {unknown} data - The parsed JSON.
   * @throws {ConfigInvalidError} If the data is no Miso config, its model is invalid, an `elements` entry is invalid or
   * of the wrong kind for its section, or a mapping is invalid. Carries all findings of the failed step.
   * @return {ModelContext} The model context of the config.
   */
  private static validate(data: unknown): ModelContext {
    const candidate = (data ?? {}) as Partial<IMisoConfig>;
    const requiredKeys: [string, unknown][] = [
      ["$schema", candidate.$schema],
      ["id", candidate.id],
      ["model", candidate.model],
    ];
    const missing: ConfigFinding[] = requiredKeys
      .filter(([, value]) => !value)
      .map(([path]) => ({ severity: "problem", path, message: "missing" }));

    if (missing.length > 0) {
      throw new ConfigInvalidError("The config file is no Miso config.", missing);
    }

    const config: IMisoConfig = ConfigService.withDefaults(candidate);
    let model: RamenModel;

    try {
      model = RamenModel.import(structuredClone(config.model));
    } catch (error: unknown) {
      const message: string = error instanceof Error ? error.message : String(error);

      throw new ConfigInvalidError("The model in the config is invalid.", [{ severity: "problem", path: "model", message }], {
        cause: error,
      });
    }

    const context: ModelContext = createModelContext(config, model);
    const findings: ConfigFinding[] = checkConfigSettings(context);
    const problemCount: number = findings.filter((finding) => finding.severity === "problem").length;

    if (problemCount > 0) {
      throw new ConfigInvalidError(`The settings in the config have ${problemCount} problem(s).`, findings);
    }

    [...findings.map((finding) => `${finding.path}: ${finding.message}`), ...collectConfigWarnings(context)].forEach((warning) =>
      logger.warn(`Miso config: ${warning}`),
    );

    return context;
  }

  /**
   * Fills the sections a config may leave out with their defaults ("nothing configured"), so that every reader gets a
   * complete config. Mirrors the defaults of the client's config schema.
   *
   * @param {Partial<IMisoConfig>} config - The config as read, its required keys checked.
   * @returns {IMisoConfig} A shallow copy with all sections.
   */
  private static withDefaults(config: Partial<IMisoConfig>): IMisoConfig {
    return {
      ...config,
      general: { ...config.general, templates: config.general?.templates ?? [] },
      elements: {
        ...config.elements,
        classifiers: config.elements?.classifiers ?? {},
        annotations: config.elements?.annotations ?? {},
      },
      editors: {
        ...config.editors,
        text: { ...config.editors?.text, mappings: config.editors?.text?.mappings ?? [] },
      },
    } as IMisoConfig;
  }
}
