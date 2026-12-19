import "./style.css";

// /?viewer keeps the original asset-inspection UI; /?editor opens the level
// editor; the game itself is the default.
const q = new URLSearchParams(location.search);
if (q.has("viewer")) {
  import("./viewer");
} else if (q.has("editor")) {
  import("./editor/editor");
} else {
  import("./game/game");
}
