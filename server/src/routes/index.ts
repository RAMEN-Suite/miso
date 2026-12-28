import express, { Router } from "express";
import faviconRoutes from "./favicon.routes.js";
import configRoutes from "./config.routes.js";
import elementRoutes from "./elements.routes.js";
import hierarchyRoutes from "./hierarchy.routes.js";
import healthRoutes from "./health.routes.js";
import searchRoutes from "./search.routes.js";
import toolRoutes from "./tool.routes.js";

const router: Router = express.Router();

router.use("/health", healthRoutes);
router.use("/config", configRoutes);
router.use("/favicon", faviconRoutes);
router.use("/elements", elementRoutes);
router.use("/search", searchRoutes);
router.use("/hierarchy", hierarchyRoutes);
router.use("/tools", toolRoutes);

export default router;
