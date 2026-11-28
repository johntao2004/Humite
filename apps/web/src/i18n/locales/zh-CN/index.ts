import type { DeepMessageSchema, MessageKeyOf } from "../../types";
import ai from "./ai";
import auth from "./auth";
import catalog from "./catalog";
import common from "./common";
import content from "./content";
import domain from "./domain";
import errors from "./errors";
import knowledge from "./knowledge";
import metadata from "./metadata";
import nav from "./nav";
import notes from "./notes";
import permissions from "./permissions";
import profile from "./profile";
import reader from "./reader";
import settings from "./settings";
import ui from "./ui";
import vault from "./vault";

export const zhMessages = {
  common,
  nav,
  auth,
  settings,
  profile,
  errors,
  domain,
  ui,
  permissions,
  catalog,
  metadata,
  ai,
  reader,
  content,
  knowledge,
  notes,
  vault,
} as const;

export type Messages = DeepMessageSchema<typeof zhMessages>;
export type MessageKey = MessageKeyOf<Messages>;
