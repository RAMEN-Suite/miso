import NotFoundError from "../errors/notFound.error.js";
import UpstreamError from "../errors/upstream.error.js";
import { FaviconResponse } from "../models/types.js";
import { env } from "../env.js";

export default class FaviconService {
  /**
   * Retrieves the favicon from the URL defined in the FAVICON_URL environment variable.
   *
   * @throws {NotFoundError} If the URL is not provided.
   * @throws {UpstreamError} If the favicon could not be loaded from the URL.
   * @return {Promise<FaviconResponse>} The retrieved favicon as a raw buffer with its content type.
   */
  public async getFavicon(): Promise<FaviconResponse> {
    const url: string | undefined = env.FAVICON_URL;

    if (!url) {
      throw new NotFoundError("URL to favicon is not provided");
    }

    let response: Response;

    try {
      response = await fetch(url);
    } catch (error: unknown) {
      throw new UpstreamError(`The favicon could not be fetched from ${url}.`, { cause: error });
    }

    if (!response.ok) {
      throw new UpstreamError(`The favicon could not be fetched from ${url} (HTTP ${response.status}).`);
    }

    const contentType: string = response.headers.get("Content-Type") ?? this.inferContentType(url);
    const arrayBuffer: ArrayBuffer = await response.arrayBuffer();

    // Convert all received data to buffer
    const data: Buffer = Buffer.from(arrayBuffer);

    return { contentType, data };
  }

  /**
   * Infers the content type of a favicon based on its URL.
   *
   * If the URL does not match any of the above, the content type defaults to `image/x-icon`.
   *
   * @param {string} url The URL of the favicon.
   * @return {string} The inferred content type of the favicon.
   */
  private inferContentType(url: string): string {
    if (url.endsWith(".ico")) {
      return "image/x-icon";
    } else if (url.endsWith(".png")) {
      return "image/png";
    } else if (url.endsWith(".jpg") || url.endsWith(".jpeg")) {
      return "image/jpeg";
    } else if (url.endsWith(".svg")) {
      return "image/svg+xml";
    }

    return "image/x-icon";
  }
}
