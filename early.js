if (navigator.standalone) document.documentElement.dataset.home = ""; // 從 iPhone 主畫面打開的
// 畫面出現前先塗上次的底色：iPhone 從主畫面打開時，最下面有一段網頁畫不到，只會沿用一開始的底色。
try {
  const color = localStorage.getItem("bg");
  if (/^#[0-9a-f]{6}$/i.test(color)) document.documentElement.style.background = color;
} catch {
  // 讀不到就用預設的。
}
