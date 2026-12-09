import express, { Request, Response, Router } from "express";
import { z } from "zod";
import HierarchyService from "../services/hierarchy.service.js";
import ConfigService from "../services/config.service.js";
import { DeleteResponse, ElementResponse, PaginationResult, ModelAttribute, ModelContext } from "../models/types.js";
import { parseHierarchyQuery } from "../utils/helper.js";
import { filterableProperties } from "../utils/filter.js";
import { decodeCursor, HierarchyCursor, querySignature as createQuerySignature } from "../utils/cursor.js";
import { parseRequest, uuidListSchema, uuidParamsSchema } from "../schemas/request.schema.js";

const router: Router = express.Router();

const hierarchyService: HierarchyService = new HierarchyService();

/** The body of a delete: the uuids of the nodes */
const deleteNodesBodySchema = z.object({ uuids: uuidListSchema });

/**
 * The single hierarchy listing endpoint. What is listed is decided by the `scope` in the body —
 * a Collection's children or all of its descendants, the top of the hierarchy, every node of the
 * hierarchy, or an explicit set of uuids (everything carrying one client-side tag) — with identical
 * filter, sort and cursor semantics for all of them.
 *
 * This is a **read**, not a mutation. It is a POST because the parameters do not reliably fit in a
 * URI (large uuid lists, long cursor strings, complex filters etc.)
 */
router.post("/query", async (req: Request, res: Response) => {
  const context: ModelContext = await ConfigService.getModelContext();
  const properties: Map<string, ModelAttribute> = filterableProperties(context);

  const { scope, filters, sort, order, limit, cursor } = parseHierarchyQuery(req, context, properties);
  const signature: string = createQuerySignature({ scope, filters, sort, order });
  const decodedCursor: HierarchyCursor | null = cursor ? decodeCursor(cursor, signature) : null;

  const nodes: PaginationResult<ElementResponse> = await hierarchyService.listNodes(scope, {
    filters,
    sort,
    order,
    limit,
    cursor: decodedCursor,
    signature,
    properties,
    context,
  });

  res.status(200).set("Cache-Control", "no-store").json(nodes);
});

router.get("/ancestry/:uuid", async (req: Request, res: Response) => {
  const { uuid } = parseRequest(uuidParamsSchema, req.params);

  const ancestry: ElementResponse = await hierarchyService.getAncestry(uuid);

  res.status(200).json(ancestry);
});

/**
 * Deletes one or several nodes, all or nothing, see `HierarchyService.deleteNodes`. A POST, since a DELETE body is not
 * reliably supported.
 */
router.post("/nodes/delete", async (req: Request, res: Response) => {
  const context: ModelContext = await ConfigService.getModelContext();
  const { uuids } = parseRequest(deleteNodesBodySchema, req.body ?? {});
  const result: DeleteResponse = await hierarchyService.deleteNodes(context, uuids);

  res.status(200).json(result);
});

export default router;
