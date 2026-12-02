import express, { Request, Response, Router } from "express";
import { ElementResponse, PaginationResult } from "../models/types.js";
import { parseRequest } from "../schemas/request.schema.js";
import { searchQuerySchema } from "../schemas/requestFormats.schema.js";
import SearchService from "../services/search.service.js";

const router: Router = express.Router({ mergeParams: true });
const searchService: SearchService = new SearchService();

router.get("/", async (req: Request, res: Response) => {
  const query = parseRequest(searchQuerySchema, req.query);

  const nodes: PaginationResult<ElementResponse> = await searchService.searchNodes(query);

  res.status(200).json(nodes);
});

export default router;
