import express, { Request, Response, Router } from "express";
import ElementService from "../services/element.service.js";
import { ElementResponse, WriteResponse } from "../models/types.js";
import { elementQuerySchema, parseRequest, propertiesPatchSchema, uuidParamsSchema } from "../schemas/request.schema.js";
import { WritePayload, writePayloadSchema } from "../schemas/requestFormats.schema.js";
import { createSystemStamp } from "../utils/systemAttributes.js";

const router: Router = express.Router();

const elementService: ElementService = new ElementService();

/**
 * A Collection, Content or Entity with its annotations, in the element format. `shapes` (comma-separated shape refs)
 * limits them to the top-level annotations of these annotation shapes.
 */
router.get("/:uuid", async (req: Request, res: Response) => {
  const { uuid } = parseRequest(uuidParamsSchema, req.params);
  const { shapes } = parseRequest(elementQuerySchema, req.query);

  const element: ElementResponse = await elementService.getElement(uuid, { shapes });

  res.status(200).json(element);
});

/**
 * Writes the changed nodes and relations of a graph in one transaction (create, update, delete, attach, remove).
 */
router.post("/", async (req: Request, res: Response) => {
  const payload: WritePayload = parseRequest(writePayloadSchema, req.body ?? {});
  const result: WriteResponse = await elementService.write(payload, createSystemStamp(req));

  res.status(200).json(result);
});

/**
 * Updates single properties of a Collection, Content or Entity, validated against its type.
 */
router.patch("/:uuid", async (req: Request, res: Response) => {
  const { uuid } = parseRequest(uuidParamsSchema, req.params);
  const { properties } = parseRequest(propertiesPatchSchema, req.body ?? {});

  const updatedNode: ElementResponse = await elementService.patchNodeProperties(uuid, properties, createSystemStamp(req));

  res.status(200).json(updatedNode);
});

export default router;
