// 这些为前端演示样本，不是生产书库、真实用户或数据库初始化结果；真实数据来自 API。
// These frontend demo fixtures are not production books, real users or database initialization results; real data comes from APIs.
import type { Book, ManagedUser, RecycleBinEntry } from "../domain/types";
import { getActiveLocale } from "../i18n/active-locale";
import type { AppLocale } from "../i18n/types";

const covers = [
  "/covers/mountains-autumn.jpg",
  "/covers/lighthouse-stars.jpg",
  "/covers/botanical-window.jpg",
  "/covers/bell-tower.jpg",
  "/covers/fog-city.jpg",
  "/covers/whale-sky.jpg",
];

type LocalizedDemoBookMeta = {
  title: string;
  author: string;
  description: string;
  format: "EPUB" | "PDF";
  wordCount: string;
  series?: string;
  libraryRoot: string;
  tags: string[];
};

const sourceBooksZh: readonly LocalizedDemoBookMeta[] = [
  { title: "山川与灯火", author: "顾远", description: "一趟徒步，一盏孤灯，照见人心的来路与归途。", format: "EPUB", wordCount: "长篇小说 · 38.2万字", series: "灯火集", libraryRoot: "家庭藏书", tags: ["文学", "收藏"] },
  { title: "夜航记", author: "林栖迟", description: "沿着星图和潮汐，寻找一座只在午夜亮起的灯塔。", format: "PDF", wordCount: "旅行随笔", series: "灯火集", libraryRoot: "主书库", tags: ["随笔"] },
  { title: "夏日植物学", author: "苏与白", description: "在窗边记录叶片、气味和漫长夏日里细微的光。", format: "PDF", wordCount: "自然笔记", series: "灯火集", libraryRoot: "主书库", tags: ["文学", "收藏"] },
  { title: "城与钟声", author: "言之", description: "钟楼敲响以前，每一条旧街都保存着自己的时间。", format: "EPUB", wordCount: "城市随笔", series: "灯火集", libraryRoot: "家庭藏书", tags: ["随笔"] },
  { title: "雾港信使", author: "北川", description: "穿过雾中的桥，把一封迟到了十年的信送到城里。", format: "EPUB", wordCount: "幻想小说", libraryRoot: "主书库", tags: ["文学", "收藏"] },
  { title: "鲸落之时", author: "迟小椰", description: "关于海洋、迁徙与生命循环的温柔自然史。", format: "PDF", wordCount: "自然科学", libraryRoot: "主书库", tags: ["随笔"] },
  { title: "灯塔以南", author: "沈知行", description: "在海风吹过的地方，重新学习等待。", format: "EPUB", wordCount: "中篇小说", libraryRoot: "家庭藏书", tags: ["文学", "收藏"] },
  { title: "微光标本", author: "周砚秋", description: "一本收集日常微光的图文笔记。", format: "PDF", wordCount: "图文随笔", libraryRoot: "主书库", tags: ["随笔"] },
  { title: "纸上群山", author: "叶疏影", description: "从旧地图与家书中拼出远方山脉。", format: "EPUB", wordCount: "历史随笔", libraryRoot: "主书库", tags: ["文学", "收藏"] },
  { title: "慢读手册", author: "陈默", description: "为数字时代重新设计一套不赶时间的阅读方法。", format: "EPUB", wordCount: "阅读方法", libraryRoot: "家庭藏书", tags: ["随笔"] },
  { title: "风从书页来", author: "温以宁", description: "十二次阅读与十二段季节的往返。", format: "EPUB", wordCount: "散文集", libraryRoot: "主书库", tags: ["文学", "收藏"] },
  { title: "海岸线之外", author: "乔木", description: "从海岸到岛屿的地理观察。", format: "PDF", wordCount: "地理随笔", libraryRoot: "主书库", tags: ["随笔"] },
];

const sourceBooksEn: readonly LocalizedDemoBookMeta[] = [
  { title: "Mountains and Lanterns", author: "Gu Yuan", description: "A solitary walk and a distant lantern tracing where the heart comes from and returns.", format: "EPUB", wordCount: "Novel · 382k chars", series: "Lantern Collection", libraryRoot: "Family Library", tags: ["Literature", "Favorites"] },
  { title: "Night Voyage", author: "Lin Qichi", description: "Following star charts and tides toward a lighthouse that lights only at midnight.", format: "PDF", wordCount: "Travel Essays", series: "Lantern Collection", libraryRoot: "Main Library", tags: ["Essays"] },
  { title: "Summer Botany", author: "Su Yubai", description: "Recording leaves, scents, and subtle light by the window through long summer days.", format: "PDF", wordCount: "Nature Notes", series: "Lantern Collection", libraryRoot: "Main Library", tags: ["Literature", "Favorites"] },
  { title: "City and Bells", author: "Yan Zhi", description: "Before the bell tower tolls, every old street keeps its own sense of time.", format: "EPUB", wordCount: "Urban Essays", series: "Lantern Collection", libraryRoot: "Family Library", tags: ["Essays"] },
  { title: "Mist Harbor Courier", author: "Bei Chuan", description: "Crossing the fog-bound bridge to deliver a letter ten years overdue.", format: "EPUB", wordCount: "Fantasy Fiction", libraryRoot: "Main Library", tags: ["Literature", "Favorites"] },
  { title: "When Whales Fall", author: "Chi Xiaoye", description: "A quiet natural history of oceans, migration, and cycles of life.", format: "PDF", wordCount: "Natural Science", libraryRoot: "Main Library", tags: ["Essays"] },
  { title: "South of the Lighthouse", author: "Shen Zhixing", description: "Where sea winds blow, learning once again how to wait.", format: "EPUB", wordCount: "Novella", libraryRoot: "Family Library", tags: ["Literature", "Favorites"] },
  { title: "Specimens of Faint Light", author: "Zhou Yanqiu", description: "An illustrated notebook gathering quiet moments of everyday light.", format: "PDF", wordCount: "Illustrated Essays", libraryRoot: "Main Library", tags: ["Essays"] },
  { title: "Mountains on Paper", author: "Ye Shuying", description: "Piecing together distant ranges from old maps and family letters.", format: "EPUB", wordCount: "Historical Essays", libraryRoot: "Main Library", tags: ["Literature", "Favorites"] },
  { title: "A Handbook for Slow Reading", author: "Chen Mo", description: "Rethinking an unhurried way of reading for the digital age.", format: "EPUB", wordCount: "Reading Craft", libraryRoot: "Family Library", tags: ["Essays"] },
  { title: "Wind from the Pages", author: "Wen Yining", description: "Twelve readings and twelve returns across the turning seasons.", format: "EPUB", wordCount: "Essay Collection", libraryRoot: "Main Library", tags: ["Literature", "Favorites"] },
  { title: "Beyond the Coastline", author: "Qiao Mu", description: "Geographic field observations from mainland shores to outer islands.", format: "PDF", wordCount: "Geography Essays", libraryRoot: "Main Library", tags: ["Essays"] },
];

export function getDemoBooks(locale: AppLocale = getActiveLocale()): Book[] {
  const source = locale === "en" ? sourceBooksEn : sourceBooksZh;
  return source.map((book, index) => ({
    id: `book-${index + 1}`,
    fileId: `book-${index + 1}`,
    title: book.title,
    author: book.author,
    series: book.series,
    description: book.description,
    format: book.format,
    coverUrl: covers[index % covers.length],
    progress: index < 2 ? [68, 42][index] : 0,
    wordCount: book.wordCount,
    addedAt: new Date(Date.UTC(2026, 7, 18 - index)).toISOString(),
    libraryRoot: book.libraryRoot,
    relativePath: `${book.author}/${book.title}.${book.format.toLowerCase()}`,
    fingerprint: `sha256:${String(index + 1).padStart(2, "0")}d7c9a2e8b0f4a1c6e5b7d9f2a4c8e6b1d3f5a7c9e0`,
    status: "AVAILABLE",
    tags: [...book.tags],
  }));
}

export const demoBooks: Book[] = getDemoBooks("zh-CN");

export function getDemoUsers(locale: AppLocale = getActiveLocale()): ManagedUser[] {
  const isEn = locale === "en";
  return [
    {
      id: "user-owner",
      username: "owner",
      displayName: isEn ? "Lin" : "林",
      role: "OWNER",
      status: "ACTIVE",
      mustChangePassword: false,
      preferredLanguage: null,
      createdAt: "2026-08-18T08:00:00Z",
      lastLoginAt: "2026-08-20T02:30:00Z",
    },
    {
      id: "user-admin",
      username: "curator",
      displayName: isEn ? "Library Curator" : "书库管理员",
      role: "ADMIN",
      status: "ACTIVE",
      mustChangePassword: false,
      preferredLanguage: null,
      createdAt: "2026-08-18T09:00:00Z",
      lastLoginAt: "2026-08-19T13:12:00Z",
    },
    {
      id: "user-member",
      username: "reader",
      displayName: isEn ? "Family Member" : "家庭成员",
      role: "MEMBER",
      status: "ACTIVE",
      mustChangePassword: true,
      preferredLanguage: null,
      createdAt: "2026-08-19T11:20:00Z",
    },
  ];
}

export const demoUsers: ManagedUser[] = getDemoUsers("zh-CN");

export function getDemoRecycleBin(locale: AppLocale = getActiveLocale()): RecycleBinEntry[] {
  const isEn = locale === "en";
  return [
    {
      id: "trash-1",
      bookId: "book-4",
      bookTitle: isEn ? "Letters of Sound" : "声之来信",
      bookAuthor: isEn ? "Gu Anan" : "顾安安",
      format: "EPUB",
      coverUrl: covers[3],
      originalPath: isEn ? "Main Library/Gu Anan/Letters of Sound.epub" : "主书库/顾安安/声之来信.epub",
      trashPath: isEn ? ".humite-trash/4fa12d/Letters of Sound.epub" : ".humite-trash/4fa12d/声之来信.epub",
      sizeBytes: 4_821_938,
      deletedBy: isEn ? "Library Curator" : "书库管理员",
      deletedAt: "2026-08-19T04:20:00Z",
      expiresAt: "2026-09-18T04:20:00Z",
      fingerprint: "sha256:86a92dc4d91fbd0321e5",
    },
  ];
}

export const demoRecycleBin: RecycleBinEntry[] = getDemoRecycleBin("zh-CN");

const demoChapterZh = [
  "黄昏从山脊落下来时，河面先暗了一层。远处最后一班渡船收起绳索，木桨在水里划出细长的纹路，像有人把一天的光慢慢折进书页。",
  "顾远沿着旧石阶往上走。背包里只有一册地图、一支铅笔和那封没有署名的信。他已经走了七天，仍不知道写信的人为何只留下三个字：去灯下。",
  "山里的灯并不多。每隔很远，才有一扇窗在暮色里亮起。那一点暖黄既不催促，也不挽留，只安静地告诉路上的人：这里有人生活过，今晚也仍会有人守着火。",
  "转过最后一道弯，他看见湖边的屋子。屋檐压得很低，枫叶落满台阶。一位老人站在门口，像已经等了许多年，又像只是刚刚听见脚步声。",
  "‘信带来了吗？’老人问。顾远点头，却没有立刻把信递出去。河谷里起了风，灯影在水面轻轻摇晃。他忽然明白，有些路不是为了抵达，而是让人终于愿意打开一直不敢读的那一页。",
];

const demoChapterEn = [
  "As dusk settled down the mountain ridge, the river surface darkened first. In the distance, the last ferry drew in its mooring rope; wooden oars etched slender ripples across the water, as if someone were slowly folding the day's light into the pages of a book.",
  "Gu Yuan climbed the worn stone steps. Inside his pack were only a map, a pencil, and the unsigned letter. He had walked for seven days and still did not know why the sender had left only three words: Under the lamp.",
  "Few lights shone in the mountains. Only at long intervals did a single window glow against the twilight. That warm amber neither hurried nor detained the traveler; it simply offered quiet reassurance: people had lived here, and tonight someone would still keep the hearth.",
  "Rounding the final bend, he saw the cottage beside the lake. Low eaves hung over steps covered in maple leaves. An elder stood in the doorway, looking as if they had waited for years, or had only just heard his footsteps.",
  "\"Did you bring the letter?\" the elder asked. Gu Yuan nodded, yet did not hand it over right away. A breeze rose through the valley, and lantern reflections swayed gently on the water. All at once he understood that some journeys are not meant for arrival—they exist so a traveler finally dares to open the page left unread.",
];

export function getDemoChapter(locale: AppLocale = getActiveLocale()): string[] {
  return locale === "en" ? [...demoChapterEn] : [...demoChapterZh];
}

export const demoChapter = demoChapterZh;
