(function () {
  var ring = document.getElementById('ring'), stage = document.getElementById('stage'), scaler = document.getElementById('scale');
  var N = 12, STEP = 30, R = 214, W = 104, H = 120, WD = ['SUN','MON','TUE','WED','THU','FRI','SAT'];
  var ev = {2:['pollination'],3:['meeting'],5:['bloom'],9:['pollination'],10:['meeting','bloom'],12:['pollination'],14:['bloom'],16:['pollination'],17:['meeting'],20:['bloom'],23:['pollination'],24:['meeting'],27:['bloom'],31:['meeting']};
  var sel = 3, ang = -90, vel = 0, target = null, drag = null, idle = 0, moved = false;
  function angleOf(d) { var i = d - 1; return (i % N) * STEP + (Math.floor(i / N) % 2) * STEP / 2; }
  function build() {
    ring.innerHTML = '';
    for (var i = 0; i < 36; i++) {
      var d = i + 1, real = d <= 31, e = ev[d] || [], b = document.createElement('button');
      b.className = 'hive-cell' + (!real ? ' is-empty' : d === sel ? ' is-selected' : e.length ? ' is-active' : '');
      b.dataset.a = angleOf(d);
      b.style.cssText = 'width:' + W + 'px;height:' + H + 'px;margin-left:' + (-W / 2) + 'px;top:' + (Math.floor(i / N) * H * .78 - 30) + 'px;transform:rotateY(' + angleOf(d) + 'deg) translateZ(' + R + 'px)';
      b.setAttribute('aria-label', real ? WD[(d + 1) % 7] + ' ' + d + ' December' : 'empty');
      b.innerHTML = '<span class="rim hx"><span class="wax hx">' + (real ? '<span class="wd">' + WD[(d + 1) % 7] + '</span><span class="dn">' + d + '</span><span class="dots">' + e.map(function (t) { return '<i class="dot-' + t + '"></i>'; }).join('') + '</span>' : '') + '</span></span>';
      (function (d, real) { b.onclick = function () { if (moved || !real) return; sel = d; var w = -angleOf(d), dl = ((w - ang) % 360 + 540) % 360 - 180; target = ang + dl; build(); }; })(d, real);
      ring.appendChild(b);
    }
  }
  stage.addEventListener('pointerdown', function (e) {
    var x0 = e.clientX, a0 = ang, last = x0; drag = 1; moved = false; target = null;
    function mv(ev) { if (Math.abs(ev.clientX - x0) > 5) moved = true; ang = a0 + (ev.clientX - x0) * .35; vel = (ev.clientX - last) * .35; last = ev.clientX; }
    function up() { drag = null; idle = performance.now(); setTimeout(function () { moved = false; }, 50); removeEventListener('pointermove', mv); removeEventListener('pointerup', up); }
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  });
  var still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  (function loop(now) {
    if (!drag) {
      if (target !== null) { var dd = target - ang; ang += dd * .09; if (Math.abs(dd) < .05) { ang = target; target = null; idle = now; } }
      else if (Math.abs(vel) > .02) { ang += vel; vel *= .94; idle = now; }
      else if (!still && now - idle > 2500) ang -= .07;
    }
    ring.style.transform = 'rotateX(-10deg) rotateY(' + ang + 'deg)';
    for (var k = 0; k < ring.children.length; k++) { var c = ring.children[k], r = ((+c.dataset.a + ang) % 360 + 540) % 360 - 180; c.style.opacity = .2 + .8 * Math.max(0, Math.cos(r * Math.PI / 180)); }
    scaler.style.transform = 'scale(' + Math.min(1, stage.clientWidth / 560, stage.clientHeight / 430) + ')';
    requestAnimationFrame(loop);
  })(0);
  build();
})();
