/**
 * Parallax Workbench — Panel Inspector seguro (construcción 100% DOM por nodos).
 * Presenta árbol jerárquico de piezas con búsqueda, aislamiento visual, separación
 * no destructiva desde pose `home`, desmontaje validado, propiedades en vivo y controles
 * de recuperar vista, cancelar gesto, deshacer, rehacer y reiniciar experimento.
 */

export function createWorkbenchInspector(container, session, opts = {}) {
  let disposed = false;
  let searchInputRef = null;
  let instrInputRef = null;
  let teacherInstrDraft = '';
  let treeBoxRef = null;
  let liveFbBadge = null;
  let liveFbMsg = null;
  let liveFbHint = null;

  // Impedir que clics o toques sobre el inspector atraviesen hacia la escena 3D
  const stopEvent = (ev) => {
    ev.stopPropagation();
  };
  if (container && container.addEventListener) {
    container.addEventListener('pointerdown', stopEvent);
    container.addEventListener('pointermove', stopEvent);
    container.addEventListener('wheel', stopEvent);
  }

  const mkTitle = (text) => {
    const p = document.createElement('p');
    p.className = 'hud-title';
    p.textContent = text;
    return p;
  };

  const mkBtn = (label, onClick, pressed = null, disabled = false) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (pressed !== null) b.setAttribute('aria-pressed', String(pressed));
    if (disabled) b.disabled = true;
    b.onclick = onClick;
    return b;
  };

  function computeDepth(part, byId) {
    let depth = 0;
    let cur = part.parentId;
    while (cur && depth < 6) {
      depth++;
      cur = byId.get(cur)?.parentId || null;
    }
    return depth;
  }

  function syncFeedbackBannerInPlace() {
    const fb = session.lastFeedback;
    if (liveFbBadge) {
      liveFbBadge.className = 'net-badge ' + (fb.level === 'ok' ? 'ok' : (fb.level === 'warn' ? 'err' : 'idle'));
      liveFbBadge.textContent = fb.code;
    }
    if (liveFbMsg) liveFbMsg.textContent = fb.message;
    if (liveFbHint) {
      liveFbHint.textContent = fb.hint || '';
      liveFbHint.hidden = !fb.hint;
    }
  }

  function render(_sess, meta = null) {
    if (disposed || !container) return;
    // Durante el arrastre continuo del deslizador, actualizar la tarjeta de estado en sitio
    // sin destruir el <input type="range"> bajo el puntero del usuario.
    if (meta && meta.live) {
      syncFeedbackBannerInPlace();
      return;
    }

    const hadSearchFocus = (
      typeof document !== 'undefined' &&
      searchInputRef &&
      document.activeElement === searchInputRef
    );
    const hadInstrFocus = (
      typeof document !== 'undefined' &&
      instrInputRef &&
      document.activeElement === instrInputRef
    );
    const prevSelStart = hadSearchFocus
      ? searchInputRef.selectionStart
      : (hadInstrFocus ? instrInputRef.selectionStart : null);
    const prevTreeScrollTop = treeBoxRef ? treeBoxRef.scrollTop : 0;

    const frag = document.createDocumentFragment();
    frag.appendChild(mkTitle('Parallax Workbench · Inspector'));

    // 1. Barra de estado / retroalimentación del banco
    const fb = session.lastFeedback;
    const fbCard = document.createElement('div');
    fbCard.className = 'net-card';
    const fbHead = document.createElement('div');
    fbHead.className = 'net-card-head';
    const fbBadge = document.createElement('span');
    fbBadge.className = 'net-badge ' + (fb.level === 'ok' ? 'ok' : (fb.level === 'warn' ? 'err' : 'idle'));
    fbBadge.textContent = fb.code;
    const fbTitle = document.createElement('span');
    fbTitle.className = 'net-step-title';
    fbTitle.textContent = session.isolatedPartId ? `Aislado: ${session.isolatedPartId}` : 'Inspección y montaje';
    fbHead.append(fbBadge, fbTitle);

    const fbMsg = document.createElement('div');
    fbMsg.className = 'net-msg';
    fbMsg.textContent = fb.message;
    const fbHint = document.createElement('div');
    fbHint.className = 'net-hint';
    fbHint.textContent = fb.hint || '';
    fbHint.hidden = !fb.hint;
    fbCard.append(fbHead, fbMsg, fbHint);
    liveFbBadge = fbBadge;
    liveFbMsg = fbMsg;
    liveFbHint = fbHint;
    frag.appendChild(fbCard);

    // 1b. Barra de Aula Workbench HTTP/SSE (solo visible cuando el rol es master o student)
    instrInputRef = null;
    const cls = session.classroomState;
    const clsActs = session.classroomActions;
    if (cls && (cls.role === 'master' || cls.role === 'student')) {
      const clsCard = document.createElement('div');
      clsCard.className = 'net-card';
      const clsHead = document.createElement('div');
      clsHead.className = 'net-card-head';
      const clsBadge = document.createElement('span');
      const isOk = cls.syncStatus === 'synced' && cls.connected;
      const isWarn = cls.syncStatus === 'stale' || cls.syncStatus === 'local_practice' || !cls.connected;
      clsBadge.className = 'net-badge ' + (isOk ? 'ok' : (isWarn ? 'err' : 'idle'));
      if (cls.role === 'master') {
        clsBadge.textContent = cls.hasTeacherToken ? `DOCENTE · REV #${cls.localRevision}` : 'DOCENTE · SIN TOKEN';
      } else if (cls.syncStatus === 'local_practice') {
        clsBadge.textContent = 'PRÁCTICA LOCAL';
      } else if (cls.syncStatus === 'stale') {
        clsBadge.textContent = `DESACTUALIZADA · #${cls.localRevision}`;
      } else {
        clsBadge.textContent = cls.connected ? `AULA SYNC · REV #${cls.localRevision}` : 'SIN CONEXIÓN';
      }
      const clsSub = document.createElement('span');
      clsSub.className = 'net-step-title';
      clsSub.textContent = `Sesión: ${cls.sessionId}`;
      clsHead.append(clsBadge, clsSub);
      clsCard.appendChild(clsHead);

      if (cls.role === 'master') {
        const instrInp = document.createElement('input');
        instrInp.type = 'text';
        instrInp.className = 'net-input wb-search';
        instrInp.maxLength = 240;
        instrInp.placeholder = 'Consigna breve para el aula (ej. Reconecta P02)…';
        instrInp.value = teacherInstrDraft || cls.instruction || '';
        instrInp.setAttribute('aria-label', 'Consigna del docente para el aula');
        instrInp.oninput = () => { teacherInstrDraft = instrInp.value; };
        instrInputRef = instrInp;
        clsCard.appendChild(instrInp);

        const mGrid = document.createElement('div');
        mGrid.className = 'btn-grid';
        mGrid.style.marginTop = '6px';
        mGrid.style.marginBottom = '0';
        mGrid.append(
          mkBtn('📢 Compartir foco', () => {
            if (clsActs && clsActs.shareFocus) {
              clsActs.shareFocus(session.selectedPartId, teacherInstrDraft);
            }
          }, null, !cls.hasTeacherToken),
          mkBtn('📸 Instantánea aula', () => {
            if (clsActs && clsActs.publishSnapshot) {
              clsActs.publishSnapshot(session.selectedPartId, teacherInstrDraft);
            }
          }, null, !cls.hasTeacherToken),
        );
        clsCard.appendChild(mGrid);
      } else {
        const clsMsg = document.createElement('div');
        clsMsg.className = 'net-msg';
        if (cls.syncStatus === 'local_practice') {
          const pend = cls.pendingRemoteRevision > cls.localRevision ? ` (aula en rev. #${cls.pendingRemoteRevision})` : '';
          clsMsg.textContent = `Práctica local separada${pend}. Tus cambios locales no se envían al aula.`;
        } else if (cls.syncStatus === 'stale') {
          clsMsg.textContent = `Réplica desactualizada (último estado coherente rev. #${cls.localRevision}).`;
        } else {
          clsMsg.textContent = cls.instruction || 'Siguiendo al docente. Tu cámara e inspección son locales.';
        }
        clsCard.appendChild(clsMsg);

        const sGrid = document.createElement('div');
        sGrid.className = 'btn-grid';
        sGrid.style.marginTop = '6px';
        sGrid.style.marginBottom = '0';
        if (cls.focusId) {
          sGrid.appendChild(mkBtn(`🎯 Foco: ${cls.focusId}`, () => {
            session.selectPart(cls.focusId);
          }));
        }
        if (cls.syncStatus !== 'local_practice') {
          sGrid.appendChild(mkBtn('Práctica local', () => {
            if (clsActs && clsActs.enterLocalPractice) clsActs.enterLocalPractice();
          }));
        }
        if (cls.syncStatus === 'local_practice' || cls.syncStatus === 'stale') {
          sGrid.appendChild(mkBtn('↻ Resincronizar', () => {
            if (clsActs && clsActs.resyncClassroom) clsActs.resyncClassroom();
          }));
        }
        if (sGrid.children.length > 0) clsCard.appendChild(sGrid);
      }
      frag.appendChild(clsCard);
    }

    // 2. Acciones rápidas globales del banco (separando vista local de reinicio científico)
    const topActs = document.createElement('div');
    topActs.className = 'btn-grid';
    topActs.append(
      mkBtn('↶ Deshacer', () => session.undo(), null, !session.canUndo()),
      mkBtn('↷ Rehacer', () => session.redo(), null, !session.canRedo()),
      mkBtn('Recuperar vista', () => session.recoverView()),
      mkBtn('Cancelar (Esc)', () => session.cancelActiveGesture('button')),
      mkBtn(session.isolatedPartId ? 'Ver todo' : 'Aislar pieza', () => {
        if (session.isolatedPartId) session.isolatePart(null);
        else if (session.selectedPartId) session.isolatePart(session.selectedPartId);
      }, Boolean(session.isolatedPartId), !session.selectedPartId && !session.isolatedPartId),
      mkBtn('Reiniciar exp.', () => session.resetExperiment()),
    );
    frag.appendChild(topActs);

    // 3. Buscador y árbol jerárquico de piezas
    frag.appendChild(mkTitle('Árbol de piezas'));
    const searchInp = document.createElement('input');
    searchInp.type = 'search';
    searchInp.className = 'net-input wb-search';
    searchInp.placeholder = 'Buscar pieza, puerto (P01, eth2, tapa, pcb)…';
    searchInp.value = session.searchQuery;
    searchInp.setAttribute('aria-label', 'Buscar pieza en el ensamblaje');
    searchInp.oninput = () => session.setSearchQuery(searchInp.value);
    searchInputRef = searchInp;
    frag.appendChild(searchInp);

    const allParts = session.listParts();
    const byId = new Map(allParts.map((p) => [p.id, p]));
    const filtered = session.getFilteredParts();

    const treeBox = document.createElement('div');
    treeBox.className = 'wb-tree';
    treeBoxRef = treeBox;
    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'net-msg';
      empty.textContent = 'Sin coincidencias en el inventario.';
      treeBox.appendChild(empty);
    } else {
      for (const part of filtered) {
        const depth = computeDepth(part, byId);
        const indentPx = Math.min(40, depth * 8);
        const row = document.createElement('button');
        row.type = 'button';
        row.className = depth > 0 ? 'wb-tree-item wb-child' : 'wb-tree-item';
        if (indentPx > 0) {
          row.style.marginLeft = `${indentPx}px`;
          row.style.width = `calc(100% - ${indentPx}px)`;
        } else {
          row.style.width = '100%';
        }
        row.setAttribute('aria-pressed', String(part.id === session.selectedPartId));

        const inspVal = session.getInspectionFactor(part.id);
        const badges = [];
        if (!part.installed) badges.push('BANDEJA');
        else if (inspVal > 0.01) badges.push(`VER ${Math.round(inspVal * 100)}%`);
        if (part.statusTag) badges.push(part.statusTag);
        else if (part.alias && depth === 0) badges.push(part.alias);

        const prefix = depth === 0 ? '▾ ' : '└ ';
        const lblSpan = document.createElement('span');
        lblSpan.className = 'wb-tree-label';
        lblSpan.textContent = `${prefix}${part.label}`;
        row.title = badges.length ? `${part.label} · ${badges.join(' · ')}` : part.label;
        row.appendChild(lblSpan);

        if (badges.length > 0) {
          const bdgSpan = document.createElement('span');
          const isWarn = !part.installed || badges.includes('CRÍTICA') || badges.includes('BLOQUEADO') || badges.includes('ADMIN OFF') || badges.includes('OFF');
          bdgSpan.className = isWarn ? 'wb-tree-badge warn' : 'wb-tree-badge';
          bdgSpan.textContent = badges.join(' · ');
          row.appendChild(bdgSpan);
        }

        row.onclick = () => session.selectPart(part.id);
        treeBox.appendChild(row);
      }
    }
    frag.appendChild(treeBox);

    // 4. Propiedades y acciones de la pieza seleccionada
    const details = session.inspectSelected();
    if (details) {
      frag.appendChild(mkTitle(`Propiedades · ${details.label}`));
      const propCard = document.createElement('div');
      propCard.className = 'net-card';

      const propPre = document.createElement('pre');
      propPre.className = 'net-headers';
      const lines = [`ID: ${details.id} (${details.kind})`];
      for (const [k, v] of details.properties || []) {
        lines.push(`${k}: ${v}`);
      }
      propPre.textContent = lines.join('\n');
      propCard.appendChild(propPre);

      // Control continuo de inspección visual (si la pieza admite separación visual no destructiva)
      if (details.separableVisual && details.installed) {
        const curFactor = session.getInspectionFactor(details.id);
        const slBlock = document.createElement('div');
        slBlock.className = 'slider-block';
        slBlock.style.marginTop = '8px';
        const head = document.createElement('div');
        head.className = 'slider-head';
        const lbl = document.createElement('label');
        lbl.textContent = details.visualSliderLabel || 'Separación visual (solo inspección)';
        const val = document.createElement('strong');
        val.textContent = `${Math.round(curFactor * 100)}%`;
        head.append(lbl, val);

        const inp = document.createElement('input');
        inp.type = 'range';
        inp.min = '0';
        inp.max = '1';
        inp.step = '0.05';
        inp.value = String(curFactor);
        inp.oninput = () => {
          const f = Number(inp.value);
          val.textContent = `${Math.round(f * 100)}%`;
          session.setInspectionFactor(details.id, f, { live: true });
        };
        inp.onchange = () => {
          const f = Number(inp.value);
          val.textContent = `${Math.round(f * 100)}%`;
          session.setInspectionFactor(details.id, f, { live: false });
        };
        slBlock.append(head, inp);
        propCard.appendChild(slBlock);
      }

      // Acciones permitidas por el adaptador del laboratorio
      if (Array.isArray(details.actions) && details.actions.length > 0) {
        const actGrid = document.createElement('div');
        actGrid.className = 'btn-grid';
        actGrid.style.marginTop = '8px';
        actGrid.style.marginBottom = '0';
        for (const act of details.actions) {
          actGrid.appendChild(mkBtn(act.label, () => {
            if (act.visualFactor !== undefined) {
              session.setInspectionFactor(details.id, act.visualFactor);
            } else if (typeof act.onVisualAction === 'function') {
              act.onVisualAction();
            } else if (act.command) {
              session.commitCommand(act.command);
            }
          }, act.pressed ?? null, Boolean(act.disabled)));
        }
        propCard.appendChild(actGrid);
      }

      frag.appendChild(propCard);
    }

    // 5. Enlace rápido al ejercicio guiado de la Entrega 1 (si el adaptador expone Ping/Pre-cableado)
    if (opts.renderLabShortcuts) {
      opts.renderLabShortcuts(frag, mkTitle, mkBtn);
    }

    container.replaceChildren(frag);
    if (treeBoxRef && prevTreeScrollTop > 0) {
      treeBoxRef.scrollTop = prevTreeScrollTop;
    }
    if (hadSearchFocus && searchInputRef && searchInputRef.focus) {
      searchInputRef.focus();
      if (prevSelStart !== null && searchInputRef.setSelectionRange) {
        searchInputRef.setSelectionRange(prevSelStart, prevSelStart);
      }
    } else if (hadInstrFocus && instrInputRef && instrInputRef.focus) {
      instrInputRef.focus();
      if (prevSelStart !== null && instrInputRef.setSelectionRange) {
        instrInputRef.setSelectionRange(prevSelStart, prevSelStart);
      }
    }
  }

  const unsub = session.subscribe(render);
  render();

  return {
    render,
    dispose() {
      disposed = true;
      unsub();
      if (container && container.removeEventListener) {
        container.removeEventListener('pointerdown', stopEvent);
        container.removeEventListener('pointermove', stopEvent);
        container.removeEventListener('wheel', stopEvent);
      }
    },
  };
}
