import type { DeepMessageSchema } from "../../types";
import type zhDomain from "../zh-CN/domain";

const domain = {
  themaUnknown: "Unknown code ({code})",
  languageUnknown: "Unrecognized language",
  languageUnspecified: "Unspecified language",
  languageListSeparator: ", ",
  publicationYearOnly: "{year}",
  annotationColors: {
    YELLOW: "Yellow",
    GREEN: "Green",
    PINK: "Pink",
    BLUE: "Blue",
    ORANGE: "Orange",
  },
} satisfies DeepMessageSchema<typeof zhDomain>;

export default domain;
