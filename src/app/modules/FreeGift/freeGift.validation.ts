import { z } from "zod";

const name = (label: string) =>
  z
    .string({ required_error: `${label} is required` })
    .trim()
    .min(1, `${label} is required`)
    .max(80, `${label} is too long`);

const signup = z
  .object({
    firstName: name("First name"),
    lastName: name("Last name"),
    email: z
      .string({ required_error: "Email is required" })
      .trim()
      .toLowerCase()
      .email("Enter a valid email address")
      .max(254, "Email is too long"),
    // Bot traps filled in by the form on /free-gift (see the controller). People never see the first.
    contactRef: z.string().max(200).optional(),
    openedMs: z.number().finite().optional(),
    turnstileToken: z.string().max(2048).optional(),
  })
  .strip();

const signupValidationSchema = z.object({ body: signup });

const confirmValidationSchema = z.object({
  body: z.object({ token: z.string().trim().regex(/^[a-f0-9]{64}$/, "This confirmation link is not valid") }).strip(),
});

const adminListQuerySchema = z.object({
  status: z.enum(["all", "pending", "sent", "unconfirmed"]).default("pending"),
  searchTerm: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(15),
});

const MAX_BULK = 25;

const bulkSendValidationSchema = z.object({
  body: z
    .object({
      ids: z
        .array(z.string().min(1).max(40))
        .min(1, "Pick at least one person")
        .max(MAX_BULK, `Send to at most ${MAX_BULK} people at a time`),
    })
    .strip(),
});

const MAX_DELETE = 100;

const bulkDeleteValidationSchema = z.object({
  body: z
    .object({
      ids: z
        .array(z.string().min(1).max(40))
        .min(1, "Pick at least one request")
        .max(MAX_DELETE, `Delete at most ${MAX_DELETE} requests at a time`),
    })
    .strip(),
});

export const FreeGiftValidation = {
  signupValidationSchema,
  confirmValidationSchema,
  adminListQuerySchema,
  bulkSendValidationSchema,
  bulkDeleteValidationSchema,
  MAX_BULK,
  MAX_DELETE,
};
