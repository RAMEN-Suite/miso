import { DeepReadonly } from "vue";
import {
  EditGraph,
  CollectionNode,
  ContentNode,
  EntityNode,
  NodeAncestry,
  PaginationResult,
  HierarchyNode,
  HierarchyFilters,
  HierarchyScope,
  HierarchySort,
  ElementDiagnostic,
  ElementResponse,
  WriteResponse,
} from "../models/types";
import NetworkError from "../errors/network.error";
import { useConfigStore } from "../store/config";
import { useAppStore } from "../store/app";
import { toWritePayload } from "../utils/helper/writePayload";
import type { SearchQuery, WritePayload } from "../schemas/requestFormats.schema";
import { toAncestryPaths, toEditGraph, toNode, toNodes } from "../utils/helper/readPayload";
import { summarizeDiagnostics, toApiError } from "../utils/helper/error";

/**
 * The ApiService class provides methods for making API requests to the backend server.
 */
export default class ApiService {
  /** The base URL of the API */
  private baseUrl: string;

  /** The base URL of the hierarchy API. Used for hierarchy-related requests (ancestry, children, path validation etc.) */
  private hierarchyUrl: string;

  constructor() {
    this.baseUrl = "/api";
    this.hierarchyUrl = `${this.baseUrl}/hierarchy`;
  }

  /**
   * Builds the `fetch` options for a request sending a JSON body. Defaults to POST.
   * Every entry can be overridden, `headers` are merged with the default headers.
   *
   * @param {unknown} body - The payload, serialized with `JSON.stringify`.
   * @param {Omit<RequestInit, "body" | "headers"> & { headers?: Record<string, string> }} [overrides] - Entries replacing the defaults.
   * @returns {RequestInit} The merged request options.
   */
  private jsonBodyRequest(
    body: unknown,
    overrides: Omit<RequestInit, "body" | "headers"> & { headers?: Record<string, string> } = {},
  ): RequestInit {
    return {
      method: "POST",
      cache: "no-cache",
      credentials: "same-origin",
      referrerPolicy: "no-referrer",
      ...overrides,
      headers: {
        "Content-Type": "application/json",
        ...overrides.headers,
      },
      body: JSON.stringify(body),
    };
  }

  /**
   * Checks the health of the database connection.
   *
   * @returns {Promise<void>} A promise that resolves when the operation is complete.
   * @throws {ApiError} With code `database-unavailable` if the database is unreachable.
   */
  public async checkDatabaseConnection(): Promise<void> {
    const url: string = `${this.baseUrl}/health`;

    await this.request(url);
  }

  /**
   * Deletes one or several hierarchy nodes in one transaction (all or nothing) and shows the warnings of the validation.
   *
   * @param {string[]} uuids - The UUIDs of the nodes to delete.
   * @returns {Promise<string[]>} The UUIDs actually deleted, including Contents removed together with their Collection.
   */
  public async deleteHierarchyNodes(uuids: string[]): Promise<string[]> {
    const url: string = `${this.hierarchyUrl}/nodes/delete`;

    const response: Response = await this.request(url, this.jsonBodyRequest({ uuids }));

    const result: { deleted: string[]; diagnostics: ElementDiagnostic[] } = await response.json();

    this.reportWriteDiagnostics(result.diagnostics, "Deleted with warnings");

    return result.deleted;
  }

  /**
   * Fetches an anchor node (a Collection, Content or Entity) with the graph around it: its annotations, their nested
   * annotations, the nodes they refer to and the relations between them.
   *
   * @param {string} uuid - The UUID of the anchor node.
   * @param {object} [options] - Optional filters.
   * @param {string[]} [options.shapes] - Only top-level annotations of these annotation shapes (refs). All if omitted.
   * @param {AbortSignal} [signal] - Aborts the request, e.g. when a newer one replaces it.
   * @returns {Promise<{ node: CollectionNode | ContentNode | EntityNode; graph: EditGraph }>} The anchor node (with
   *   fingerprint and counts) and the editing graph, which contains a separate copy of the anchor; everything `unchanged`.
   */
  public async getNodeWithGraph(
    uuid: string,
    options: { shapes?: string[] } = {},
    signal?: AbortSignal,
  ): Promise<{ node: CollectionNode | ContentNode | EntityNode; graph: EditGraph }> {
    const query: string = options.shapes ? `?${new URLSearchParams({ shapes: options.shapes.join(",") }).toString()}` : "";
    const response: Response = await this.request(`${this.baseUrl}/elements/${uuid}${query}`, { signal });

    const elements: ElementResponse = await response.json();

    this.reportReadDiagnostics(`Element ${uuid}`, elements.diagnostics);

    return { node: toNode(elements, uuid) as CollectionNode | ContentNode | EntityNode, graph: toEditGraph(elements) };
  }

  /**
   * Fetches the ancestries of a hierarchy node: the paths of Collections above it, read in the element format.
   *
   * @param {string} nodeUuid - The UUID of the Collection or Content.
   * @param {AbortSignal} [signal] - Aborts the request, e.g. when the page is left.
   * @returns {Promise<NodeAncestry[]>} One path per ancestry, top-level Collection first, without the node itself.
   */
  public async getHierarchyNodeAncestry(nodeUuid: string, signal?: AbortSignal): Promise<NodeAncestry[]> {
    const url: string = `${this.hierarchyUrl}/ancestry/${nodeUuid}`;

    const response: Response = await this.request(url, { signal });

    const elements: ElementResponse = await response.json();

    this.reportReadDiagnostics(`Ancestry of ${nodeUuid}`, elements.diagnostics);

    return toAncestryPaths(elements, nodeUuid);
  }

  /**
   * Fetches one page of the nodes of one or several types (refinements included, all of one base node) whose label or
   * text contains the search input.
   *
   * @param {SearchQuery} query - The node types, search input, sort and pagination, sent as query parameters (the types
   *   comma-separated, unset ones left out).
   * @param {AbortSignal} [signal] - Aborts the request, e.g. when a newer one replaces it.
   * @returns {Promise<PaginationResult<(CollectionNode | EntityNode | ContentNode)[]>>} The page.
   */
  public async searchNodes(
    query: SearchQuery,
    signal?: AbortSignal,
  ): Promise<PaginationResult<(CollectionNode | EntityNode | ContentNode)[]>> {
    const urlParams: URLSearchParams = new URLSearchParams(
      Object.entries(query)
        .filter(([, value]) => value !== undefined)
        .map(([name, value]): [string, string] => [name, Array.isArray(value) ? value.join(",") : String(value)]),
    );

    const fetchUrl: string = `${this.baseUrl}/search?${urlParams.toString()}`;

    const response: Response = await this.request(fetchUrl, { signal });

    const result: PaginationResult<ElementResponse> = await response.json();

    this.reportReadDiagnostics(`Search results (${query.classifierRefs.join(", ")})`, result.data.diagnostics);

    return { data: toNodes<CollectionNode | EntityNode | ContentNode>(result.data), pagination: result.pagination };
  }

  /**
   * Fetches one page of a hierarchy listing. What is listed is decided by the scope: a Collection's
   * children or all of its descendants, the top of the hierarchy, every node of the hierarchy, or an
   * explicit set of uuids (everything carrying one tag).
   * Filtering, sorting and cursor pagination are identical for all of them.
   *
   * This is a read despite being a POST — the parameters do not reliably fit in a URI, and a body allows
   * more complex filters.
   *
   * @param {HierarchyScope} scope - Which set of nodes to list.
   * @param {Object} params - Filters, sort and the opaque cursor string.
   * @param {AbortSignal} [signal] - Aborts the request, e.g. when a newer one replaces it.
   * @returns {Promise<PaginationResult<HierarchyNode[]>>} A page of nodes plus pagination.
   */
  public async listHierarchyNodes(
    scope: HierarchyScope,
    params: {
      filters: DeepReadonly<HierarchyFilters> | HierarchyFilters;
      sort: DeepReadonly<HierarchySort> | HierarchySort;
      cursor: string | null;
    },
    signal?: AbortSignal,
  ): Promise<PaginationResult<HierarchyNode[]>> {
    const { filters, sort, cursor } = params;

    const url: string = `${this.hierarchyUrl}/query`;

    const payload: Record<string, unknown> = {
      scope,
      filters,
      sort: sort.target,
      order: sort.order,
      ...(cursor && { cursor }),
    };

    const response: Response = await this.request(url, this.jsonBodyRequest(payload, { signal }));

    const result: PaginationResult<ElementResponse> = await response.json();

    this.reportReadDiagnostics("Hierarchy listing", result.data.diagnostics);

    return {
      data: toNodes<HierarchyNode>(result.data),
      pagination: result.pagination,
    };
  }

  /**
   * Fetches the Miso config. It is returned as received and validated by the caller.
   *
   * @returns {Promise<unknown>} The parsed JSON response.
   */
  public async getConfig(): Promise<unknown> {
    const url: string = `${this.baseUrl}/config`;

    const response: Response = await this.request(url);

    return await response.json();
  }

  /**
   * Logs the problems of stored data that a read reports (e.g. labels that match no type of the model). Reads never fail
   * because of them.
   *
   * @param {string} what - What was read, for the log message.
   * @param {ElementDiagnostic[]} diagnostics - The diagnostics of the response.
   * @returns {void} This function does not return any value.
   */
  private reportReadDiagnostics(what: string, diagnostics: ElementDiagnostic[]): void {
    if (diagnostics.length > 0) {
      console.warn(`${what}: stored data that doesn't match the model`, diagnostics);
    }
  }

  /**
   * Shows the warnings of the server's validation of a saved write (writes with errors are rejected). All are logged to
   * the console, the first few are shown in a toast.
   *
   * @param {ElementDiagnostic[] | undefined} diagnostics - The warnings from the response.
   * @param {string} [summary] - The toast title.
   * @returns {void} This function does not return any value.
   */
  private reportWriteDiagnostics(diagnostics: ElementDiagnostic[] | undefined, summary: string = "Saved with warnings"): void {
    if (!diagnostics || diagnostics.length === 0) {
      return;
    }

    console.warn(`${summary}:`, diagnostics);

    useAppStore().addToastMessage({
      severity: "warn",
      summary,
      detail: summarizeDiagnostics(diagnostics),
      life: 8000,
    });
  }

  /**
   * Sends a request and returns its response if it is ok.
   *
   * @param {string} url - The URL.
   * @param {RequestInit} [init] - The `fetch` options.
   * @returns {Promise<Response>} The ok response.
   * @throws {NetworkError} If there is no response (server unreachable, aborted, timed out).
   * @throws {ApiError} If the response is an error, with its Problem Details.
   */
  private async request(url: string, init?: RequestInit): Promise<Response> {
    let response: Response;

    try {
      response = await fetch(url, init);
    } catch (error: unknown) {
      throw new NetworkError(error);
    }

    if (!response.ok) {
      throw await toApiError(response);
    }

    return response;
  }

  /**
   * Updates only the given properties of a Collection, Content or Entity. `null` removes a property, all others stay untouched.
   * The text body of a Content is saved with the editor only.
   *
   * @param {T} node - The node. The server checks the properties against its stored type.
   * @param {Record<string, unknown>} properties - The changed properties.
   * @param {AbortSignal} [signal] - Aborts the request, e.g. after a timeout.
   * @returns {Promise<T>} The updated node.
   */
  public async patchNode<T extends CollectionNode | ContentNode | EntityNode>(
    node: T,
    properties: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T> {
    const uuid: string = node.properties.uuid;
    const url: string = `${this.baseUrl}/elements/${uuid}`;

    const response: Response = await this.request(url, this.jsonBodyRequest({ properties }, { signal, method: "PATCH" }));

    const updated: ElementResponse = await response.json();

    return toNode(updated, uuid) as T;
  }

  /**
   * Saves the changes of a graph in one write.
   *
   * @param {EditGraph} graph - The graph; its elements that aren't `unchanged` are sent.
   * @param {AbortSignal} [signal] - Aborts the request, e.g. after a timeout.
   * @returns {Promise<WriteResponse>} The findings of the server's validation, the deleted orphans, the new fingerprints
   *   and the time of the write.
   */
  public async saveGraph(graph: EditGraph, signal?: AbortSignal): Promise<WriteResponse> {
    const url: string = `${this.baseUrl}/elements`;
    const payload: WritePayload = toWritePayload(useConfigStore().getModelContext(), graph);

    const response: Response = await this.request(url, this.jsonBodyRequest(payload, { signal }));

    const result: WriteResponse = await response.json();

    this.reportWriteDiagnostics(result.diagnostics);

    return result;
  }
}
