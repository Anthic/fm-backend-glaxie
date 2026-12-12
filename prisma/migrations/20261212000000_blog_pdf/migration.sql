-- Blog posts can now be a PDF as well as audio or video.
ALTER TYPE "BlogMediaType" ADD VALUE IF NOT EXISTS 'PDF';
