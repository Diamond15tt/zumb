import { supabase } from './supabase.js';

const QUESTIONS = [
  {
    step: '01 / 03 · El Escenario',
    question: 'Viernes 11:30 PM, vas en el carro con los compas. ¿Qué pide el cuerpo?',
    options: [
      { label: '🔥 Perreo pesado pal’ piso', weights: { perreo: 30, trap: 5, melodico: -10, chill: -15 } },
      { label: '😈 Fronteo y trap callejero', weights: { trap: 30, perreo: 5, melodico: -10, chill: -15 } },
      { label: '💔 Pa’ cantar a todo pulmón (Despecho)', weights: { melodico: 30, perreo: 5, trap: -10, chill: 5 } },
      { label: '🌴 Modo chill, playa y birra', weights: { chill: 30, melodico: 10, perreo: -10, trap: -20 } }
    ]
  },
  {
    step: '02 / 03 · Prueba a Ciegas',
    question: 'Sin ver quién canta: ¿qué vibra te engancha en los primeros 5 segundos?',
    options: [
      { label: '🥁 Dembow clásico que te hace mover la cabeza solo', weights: { perreo: 20, mainstream: 10 } },
      { label: '🎹 Un piano triste antes de que rompa el bajo', weights: { melodico: 20, trap: 10 } },
      { label: '🔊 808 agresivo y barras sin filtro', weights: { trap: 25, perreo: 5 } }
    ]
  },
  {
    step: '03 / 03 · Nivel de Calle',
    question: '¿Cómo armamos tu rotación?',
    options: [
      { label: '🏆 Lo que está pegado ahorita en los Tops', weights: { mainstream: 25 } },
      { label: '💎 Lados B y palos viejos que nadie se acuerda', weights: { mainstream: -25 } },
      { label: '🎲 Mitad hits del momento, mitad joyitas', weights: { mainstream: 5 } }
    ]
  }
];

export function renderOnboarding(container, profile, onComplete) {
  let currentIdx = 0;
  const vector = { ...profile.taste_vector };

  function clamp(val) {
    return Math.max(5, Math.min(100, val));
  }

  function renderStep() {
    const q = QUESTIONS[currentIdx];
    container.innerHTML = `
      <div class="onboarding-card">
        <span class="ob-step">${q.step}</span>
        <h1 class="ob-question">${q.question}</h1>
        <div class="ob-options">
          ${q.options.map((opt, i) => `
            <button class="ob-btn" data-idx="${i}">${opt.label}</button>
          `).join('')}
        </div>
      </div>
    `;

    container.querySelectorAll('.ob-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (navigator.vibrate) navigator.vibrate(12);
        const chosen = q.options[Number(btn.dataset.idx)];

        // Sumar pesos al vector de gustos
        for (const [key, delta] of Object.entries(chosen.weights)) {
          vector[key] = clamp((vector[key] || 50) + delta);
        }

        currentIdx++;
        if (currentIdx < QUESTIONS.length) {
          renderStep();
        } else {
          container.innerHTML = `
            <div class="onboarding-card">
              <span class="ob-step">Calibrando...</span>
              <h1 class="ob-question">Armando tu frecuencia...</h1>
            </div>
          `;
          await supabase
            .from('profiles')
            .update({ taste_vector: vector, onboarding_completed: true })
            .eq('id', profile.id);

          onComplete({ ...profile, taste_vector: vector, onboarding_completed: true });
        }
      });
    });
  }

  renderStep();
}