// 本地文章图片加载辅助，解码错误向调用者报告，不自动上传原图。
// Local article-image loading helper reports decode errors without automatically uploading the source image.
import { getActiveLocale } from "../../i18n/active-locale";
import { translate } from "../../i18n/messages";
import type { AppLocale } from "../../i18n/types";

export async function readArticleImage(
  file: File,
  locale: AppLocale = getActiveLocale(),
): Promise<HTMLImageElement> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error(translate(locale, "content.imageImport.invalidFormat"));
  }
  if (file.size > 5 * 1024 * 1024) throw new Error(translate(locale, "content.imageImport.tooLarge"));
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(translate(locale, "content.imageImport.readFailed")));
    reader.onabort = () => reject(new Error(translate(locale, "content.imageImport.readAborted")));
    reader.readAsDataURL(file);
  });
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.alt = file.name.replace(/\.[^.]+$/, "");
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(translate(locale, "content.imageImport.openFailed")));
    image.src = data;
  });
}
