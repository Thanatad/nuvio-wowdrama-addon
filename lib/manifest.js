export const PAGE_SIZE = 16;

const skipExtra = {
  name: "skip",
  isRequired: false,
  options: ["0", "16", "32", "48", "64", "80"],
};

const searchExtra = {
  name: "search",
  isRequired: false,
  isSearchable: true,
};

function catalog(id, name) {
  return {
    type: "series",
    id,
    name,
    pageSize: PAGE_SIZE,
    extraSupported: ["skip", "search"],
    extra: [skipExtra, searchExtra],
  };
}

export const manifest = {
  id: "com.wowdrama.addon",
  version: "1.0.0",
  name: "WOW-Drama",
  description: "ซีรี่ย์จีน เกาหลี ญี่ปุ่น และละครไทย จาก wow-drama.com",
  logo: "https://wow-drama.com/wp-content/uploads/2023/09/logo.png",
  background: "https://wow-drama.com/wp-content/uploads/2023/09/logo.png",
  types: ["series"],
  catalogs: [
    catalog("wd-latest", "มาใหม่"),
    catalog("wd-cn", "ซีรี่ย์จีน"),
    catalog("wd-kr", "ซีรี่ย์เกาหลี"),
    catalog("wd-jp", "ซีรี่ย์ญี่ปุ่น"),
    catalog("wd-th", "ละครไทย"),
  ],
  resources: [
    { name: "catalog", types: ["series"], idPrefixes: ["wd-"] },
    { name: "meta", types: ["series"], idPrefixes: ["wd:"] },
    { name: "stream", types: ["series"], idPrefixes: ["wd:"] },
  ],
  idPrefixes: ["wd:"],
  behaviorHints: {
    configurable: false,
    configurationRequired: false,
  },
};
