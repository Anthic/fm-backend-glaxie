import { Request, Response } from "express";
import httpStatus from "http-status";
import catchAsync from "../../../shared/catchAsync";
import sendResponse from "../../../shared/sendResponse";
import ApiError from "../../../errors/ApiErrors";
import logger from "../../../utils/logger";
import { verifyTurnstile } from "../../../utils/turnstile";
import { FreeGiftService } from "./freeGift.service";
import { FreeGiftValidation } from "./freeGift.validation";

// A person needs a moment to fill in three fields; a script posts at once.
const MIN_FILL_MS = 1500;
const SIGNUP_MESSAGE = "Please check your email to confirm";

const signup = catchAsync(async (req: Request, res: Response) => {
  const { contactRef, openedMs, turnstileToken, ...person } = req.body as {
    contactRef?: string;
    openedMs?: number;
    turnstileToken?: string;
    firstName: string;
    lastName: string;
    email: string;
  };

  // Hidden field filled in: a bot. It gets the normal answer so it learns nothing, and nothing is stored or mailed.
  if (contactRef && contactRef.trim()) {
    logger.warn("Free gift sign-up ignored: hidden field was filled in");
    sendResponse(res, { statusCode: httpStatus.OK, success: true, message: SIGNUP_MESSAGE, data: null });
    return;
  }
  // Missing or far too fast: not our form (or a page opened before this check existed).
  if (typeof openedMs !== "number" || openedMs < MIN_FILL_MS) {
    logger.warn(`Free gift sign-up refused: form was open ${typeof openedMs === "number" ? `${Math.round(openedMs)} ms` : "(not reported)"}`);
    throw new ApiError(httpStatus.BAD_REQUEST, "Please reload the page and try again.");
  }

  // Cloudflare Turnstile (only when TURNSTILE_SECRET_KEY is set).
  if ((await verifyTurnstile(turnstileToken, req.ip)) === "invalid") {
    throw new ApiError(httpStatus.BAD_REQUEST, "Please complete the security check and try again.");
  }

  const result = await FreeGiftService.signup(person);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: SIGNUP_MESSAGE,
    data: null,
  });
  // After the answer is on its way, so the form never waits for the mail server.
  void FreeGiftService.sendConfirmation(result);
});

const confirm = catchAsync(async (req: Request, res: Response) => {
  const { id, firstName, newlyConfirmed } = await FreeGiftService.confirm(req.body.token);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: "Email confirmed",
    data: { firstName },
  });
  // The gift goes out now that the address is confirmed. Never twice: sendOne guards that.
  if (newlyConfirmed) void FreeGiftService.sendAutomatically(id);
});

const getAdminList = catchAsync(async (req: Request, res: Response) => {
  const { page, limit, ...filter } = FreeGiftValidation.adminListQuerySchema.parse(req.query);
  const result = await FreeGiftService.getAdminList(filter, { page, limit });
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: "Free gift sign-ups retrieved successfully",
    meta: result.meta,
    data: result.data,
  });
});

const exportCsv = catchAsync(async (req: Request, res: Response) => {
  const { status } = FreeGiftValidation.adminListQuerySchema.pick({ status: true }).parse(req.query);
  const csv = await FreeGiftService.exportCsv(status);
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="galexis-free-gifts.csv"');
  res.setHeader("Cache-Control", "no-store");
  res.status(httpStatus.OK).send(csv);
});

const getSummary = catchAsync(async (_req: Request, res: Response) => {
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: "Free gift summary retrieved successfully",
    data: await FreeGiftService.getSummary(),
  });
});

const sendOne = catchAsync(async (req: Request, res: Response) => {
  await FreeGiftService.sendSingle(req.params.id, req.user?.email ?? "admin");
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: "Gift email sent",
    data: null,
  });
});

const sendMany = catchAsync(async (req: Request, res: Response) => {
  const results = await FreeGiftService.sendMany(req.body.ids, req.user?.email ?? "admin");
  const sent = results.filter((r) => r.ok).length;
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: `Sent ${sent} of ${results.length}`,
    data: results,
  });
});

const removeMany = catchAsync(async (req: Request, res: Response) => {
  const result = await FreeGiftService.removeMany(req.body.ids);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: result.deleted === 1 ? "Request deleted" : `${result.deleted} requests deleted`,
    data: result,
  });
});

const removeOne = catchAsync(async (req: Request, res: Response) => {
  const result = await FreeGiftService.removeMany([String(req.params.id)]);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: "Request deleted",
    data: result,
  });
});

export const FreeGiftController = { signup, confirm, exportCsv, getAdminList, getSummary, sendOne, sendMany, removeMany, removeOne };
