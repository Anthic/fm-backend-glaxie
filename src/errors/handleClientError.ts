import { Prisma } from "@prisma/client";
import { IGenericErrorMessage } from "../interfaces/error";

const handleClientError = (error: Prisma.PrismaClientKnownRequestError) => {
  let errors: IGenericErrorMessage[] = [];
  let message = "";
  const statusCode = 400;

  if (error.code === "P2025") {
    message = (error.meta?.cause as string) || "Record not found!";
    errors = [
      {
        path: "",
        message,
      },
    ];
  } else if (error.code === "P2003") {
    if (error.message.includes("delete()` invocation:")) {
      message = "Delete failed";
      errors = [
        {
          path: "",
          message,
        },
      ];
    }
  }

  // Any other database error (for example a column that a missing migration never created)
  // used to answer with an empty message, so the page only said "Something went wrong" and
  // nothing was logged. Keep the answer generic for the visitor, but write the real code to the log.
  if (!message) {
    console.error(`Prisma error ${error.code}: ${error.message.split("\n").slice(-3).join(" ").slice(0, 400)}`);
    message = "Something went wrong on our side. Please try again in a moment.";
    errors = [{ path: "", message }];
  }

  return {
    statusCode,
    message,
    errorMessages: errors,
  };
};

export default handleClientError;

//"//\nInvalid `prisma.semesterRegistration.delete()` invocation:\n\n\nAn operation failed because it depends on one or more records that were required but not found. Record to delete does not exist.",
