  const L = [
    {t:"المستوى 1: المناظر الكفء", d:"تعلم أساسيات المناظرة، وفهم هيكل النقاش، وضبط الوقت.", r:[["المشاركة في مناظرات النادي",10],["أداء أدوار مختلفة داخل النادي",3],["دعوة زوار لحضور الاجتماعات",3]], w:"المكافأة عند إتمام المستوى: شهادة مناظر كفء"}
  ];
  for (let i = 2; i <= 5; i++) L.push({t:"المستوى " + i, d:"تُضاف متطلبات هذا المستوى من نظام النادي.", r:[["متطلب 1",5],["متطلب 2",3]], w:"المكافأة عند إتمام المستوى: شهادة المستوى " + i});
  const done = L.map(l => l.r.map(() => 0));
  let cur = 0;
  const $ = id => document.getElementById(id);
  function draw() {
    $('steps').innerHTML = L.map((_, i) => '<button class="lv-step' + (i === cur ? ' is-on' : '') + '" data-i="' + i + '">' + (i + 1) + '</button>').join('');
    const l = L[cur]; $('lt').textContent = l.t; $('ld').textContent = l.d; $('rw').textContent = l.w;
    $('reqs').innerHTML = l.r.map((q, j) => '<div class="req"><span class="req-t">' + q[0] + '</span><span class="req-n' + (done[cur][j] >= q[1] ? ' is-full' : '') + '">' + done[cur][j] + ' / ' + q[1] + '</span><button class="plus" data-j="' + j + '" aria-label="إضافة">+</button></div>').join('');
    const p = Math.round(100 * l.r.reduce((s, q, j) => s + Math.min(done[cur][j], q[1]) / q[1], 0) / l.r.length);
    $('pc').textContent = p + '%'; $('pb').style.width = p + '%';
  }
  document.addEventListener('click', e => {
    const s = e.target.closest('.lv-step'), pl = e.target.closest('.plus');
    if (s) { cur = +s.dataset.i; draw(); }
    if (pl) { const j = +pl.dataset.j; if (done[cur][j] < L[cur].r[j][1]) done[cur][j]++; draw(); }
  });
  draw();
