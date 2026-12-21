import { UserRole } from "@prisma/client";
import express from "express";
import auth from "../../middlewares/auth";
import validateRequest from "../../middlewares/validateRequest";
import { freeGiftLimiter } from "../../middlewares/rateLimiter";
import { FreeGiftController } from "./freeGift.controller";
import { FreeGiftValidation } from "./freeGift.validation";

const router = express.Router();

// Public: the form on /free-gift.
router.post(
  "/",
  freeGiftLimiter,
  validateRequest(FreeGiftValidation.signupValidationSchema),
  FreeGiftController.signup
);

// Public: the link in the confirmation email (POST, so mail scanners that only open links cannot confirm).
router.post(
  "/confirm",
  freeGiftLimiter,
  validateRequest(FreeGiftValidation.confirmValidationSchema),
  FreeGiftController.confirm
);

// Admin only.
router.get("/admin", auth(UserRole.ADMIN), FreeGiftController.getAdminList);
router.get("/admin/export", auth(UserRole.ADMIN), FreeGiftController.exportCsv);
router.get("/admin/summary", auth(UserRole.ADMIN), FreeGiftController.getSummary);
router.post(
  "/admin/send",
  auth(UserRole.ADMIN),
  validateRequest(FreeGiftValidation.bulkSendValidationSchema),
  FreeGiftController.sendMany
);
router.post("/admin/:id/send", auth(UserRole.ADMIN), FreeGiftController.sendOne);
router.post(
  "/admin/delete",
  auth(UserRole.ADMIN),
  validateRequest(FreeGiftValidation.bulkDeleteValidationSchema),
  FreeGiftController.removeMany
);
router.delete("/admin/:id", auth(UserRole.ADMIN), FreeGiftController.removeOne);

export const FreeGiftRoutes = router;
