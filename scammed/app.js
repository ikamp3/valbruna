const q = document.getElementById("q"), found = document.getElementById("found"), none = document.getElementById("none");
const fold = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
try {
  const r = await fetch("../scams/library.json");
  if (!r.ok) throw new Error(r.status);
  const all = (await r.json()).map(s => ({ ...s, hay: fold([s.title, s.meta, s.card, s.pretends_to_be, s.wants, ...s.steps, ...s.signs].join(" ")) }));
  const show = () => {
    const words = fold(q.value).split(/\s+/).filter(Boolean);
    const hits = all.filter(s => words.every(w => s.hay.includes(w))).slice(0, 12);
    found.replaceChildren(...hits.map(s => {
      const li = document.createElement("li"), a = document.createElement("a"), p = document.createElement("p");
      a.href = "../scams/" + encodeURIComponent(s.slug) + "/"; a.textContent = s.title; p.className = "muted"; p.textContent = s.card;
      li.append(a, p);
      return li;
    }));
    none.hidden = hits.length > 0;
  };
  q.addEventListener("input", show);
  show();
} catch (e) {
  const a = document.createElement("a"); a.href = "../scams/"; a.textContent = "Open the scam library";
  found.replaceChildren(a); q.parentElement.hidden = true;
}
