import express, { Request, Response, Router } from "express";
import { z } from "zod";
import CollectionService from "../services/collection.service.js";
import { ElementResponse } from "../models/types.js";
import { parseRequest, uuidParamsSchema } from "../schemas/request.schema.js";

const router: Router = express.Router({ mergeParams: true });

const collectionService: CollectionService = new CollectionService();

/** The body of a properties PATCH: the changed properties by name */
const propertiesPatchSchema = z.object({ properties: z.record(z.string(), z.unknown()) });

router.get("/:uuid", async (req: Request, res: Response) => {
  const { uuid } = parseRequest(uuidParamsSchema, req.params);

  const collection: ElementResponse = await collectionService.getCollection(uuid);

  res.status(200).json(collection);
});

router.patch("/:uuid", async (req: Request, res: Response) => {
  const { uuid } = parseRequest(uuidParamsSchema, req.params);
  const { properties } = parseRequest(propertiesPatchSchema, req.body ?? {});

  const updatedCollection: ElementResponse = await collectionService.patchCollectionProperties(uuid, properties);

  res.status(200).json(updatedCollection);
});

export default router;
