import express, { Request, Response, Router } from "express";
import CollectionService from "../services/collection.service.js";
import { ElementResponse } from "../models/types.js";
import { parseRequest, uuidParamsSchema } from "../schemas/request.schema.js";

const router: Router = express.Router({ mergeParams: true });

const collectionService: CollectionService = new CollectionService();

router.get("/:uuid", async (req: Request, res: Response) => {
  const { uuid } = parseRequest(uuidParamsSchema, req.params);

  const collection: ElementResponse = await collectionService.getCollection(uuid);

  res.status(200).json(collection);
});

export default router;
