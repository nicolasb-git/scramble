/**
 * SCRAMBLE: REBORN
 * A horizontally scrolling shooter inspired by Konami's 1981 classic.
 */

const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d');

// --- CONSTANTS ---
const CANVAS_WIDTH = 1000;
const CANVAS_HEIGHT = 750;
const SCROLL_SPEED = 2.7;
const SHIP_WIDTH = 40;
const SHIP_HEIGHT = 16;
const MIN_GAP = 240; 
const STAGE_LENGTH = 3000; // Pixels per stage before transition

// Set internal canvas resolution
canvas.width = CANVAS_WIDTH;
canvas.height = CANVAS_HEIGHT;

// --- AUDIO (PROCEUDURAL) ---
const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
function playSound(freq, duration, type = 'square', drift = 0) {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
    if (drift) osc.frequency.linearRampToValueAtTime(freq + drift, audioCtx.currentTime + duration);
    gain.gain.setValueAtTime(0.1, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + duration);
}

// --- GAME STATE ---
let gameState = 'START'; 
let score = 0;
let highScore = parseInt(localStorage.getItem('scramble_highScore')) || 5000;
let fuel = 100;
let stage = 1;
let frames = 0;
let cameraX = 0;
let stageX = 0;
let shake = 0;
let lives = 3;
let invulnerableFrames = 0;
let powerWeaponTimer = 0;

// --- ENTITIES ---
let lasers = [];
let bombs = [];
let enemies = [];
let particles = [];
let bonuses = [];
let boss = null;

// --- TERRAIN ---
let terrain = {
    top: [],
    bottom: [],
    points: [], // Each point: { x, topY, bottomY, isSpike: false }
    segmentWidth: 10,
    maxPoints: Math.ceil(CANVAS_WIDTH / 10) + 20,
    feature: { type: null, timer: 0, targetY: 0 },
    currentGap: 400,
    gapTarget: 400
};

// --- STAGE CONFIG ---
const STAGES = {
    1: { name: "THE OUTSKIRTS", color: "#4a4", minGap: 300, maxGap: 550, slope: 5 },
    2: { name: "THE CAVERN", color: "#852", minGap: 280, maxGap: 450, slope: 8 },
    3: { name: "THE METROPOLIS", color: "#55a", minGap: 260, maxGap: 400, slope: 12 },
    4: { name: "THE BREACH", color: "#f55", minGap: 240, maxGap: 320, slope: 3 },
    5: { name: "COMMAND CENTER", color: "#fff", minGap: 450, maxGap: 600, slope: 2 }
};

// --- INPUTS ---
const keys = {};
window.addEventListener('keydown', e => keys[e.code] = true);
window.addEventListener('keyup', e => keys[e.code] = false);

// --- UTILS ---
const randomRange = (min, max) => Math.random() * (max - min) + min;

// --- INITIALIZATION ---
function initTerrain() {
    terrain.points = [];
    const config = STAGES[stage];
    let lastTop = 50;
    let lastBottom = CANVAS_HEIGHT - 50;

    for (let i = 0; i < terrain.maxPoints; i++) {
        const x = i * terrain.segmentWidth;
        const initialGap = terrain.currentGap || 400;
        
        // Use fixed range for initial safety but align with gap modulation
        let topY = Math.max(20, Math.min(CANVAS_HEIGHT/2 - initialGap/2, lastTop + randomRange(-config.slope, config.slope)));
        let bottomY = Math.min(CANVAS_HEIGHT - 20, Math.max(topY + initialGap, lastBottom + randomRange(-config.slope, config.slope)));
        
        terrain.points.push({ x, topY, bottomY, isSpike: false });
        lastTop = topY;
        lastBottom = bottomY;
    }
}

function updateTerrain() {
    const config = STAGES[stage];
    const firstPoint = terrain.points[0];
    
    // Shift points as we scroll
    if (cameraX > firstPoint.x + terrain.segmentWidth) {
        terrain.points.shift();
        const lastPoint = terrain.points[terrain.points.length - 1];
        const nextX = lastPoint.x + terrain.segmentWidth;

        // --- GAP MODULATOR ---
        if (frames % 200 === 0) {
            terrain.gapTarget = randomRange(config.minGap, config.maxGap);
        }
        // Smooth interpolation
        terrain.currentGap += (terrain.gapTarget - terrain.currentGap) * 0.02;

        // --- FEATURE GENERATOR (Spikes) ---
        let topY = lastPoint.topY + randomRange(-config.slope, config.slope);
        let bottomY = lastPoint.bottomY + randomRange(-config.slope, config.slope);
        let isSpike = false;

        if (terrain.feature.type === null) {
            // Chance to start a spike feature (2.5%)
            if (Math.random() < 0.025) {
                terrain.feature.type = Math.random() > 0.5 ? 'TOP' : 'BOTTOM';
                terrain.feature.timer = Math.floor(randomRange(25, 45));
                terrain.feature.targetDepth = randomRange(250, 450);
            }
        }

        if (terrain.feature.type !== null) {
            isSpike = true;
            const effectiveMinGap = Math.max(MIN_GAP, config.minGap);
            if (terrain.feature.type === 'TOP') {
                topY = lastPoint.topY + 12; 
                if (topY > terrain.feature.targetDepth) topY = terrain.feature.targetDepth;
                
                // Proactively push bottom terrain away if it's too close
                if (bottomY < topY + effectiveMinGap) {
                    bottomY = topY + effectiveMinGap;
                }
            } else {
                bottomY = lastPoint.bottomY - 12;
                if (bottomY < CANVAS_HEIGHT - terrain.feature.targetDepth) bottomY = CANVAS_HEIGHT - terrain.feature.targetDepth;
                
                // Proactively push top terrain away if it's too close
                if (topY > bottomY - effectiveMinGap) {
                    topY = bottomY - effectiveMinGap;
                }
            }
            
            terrain.feature.timer--;
            if (terrain.feature.timer <= 0) {
                terrain.feature.type = null;
            }
        }

        // Clamp to screen and handle dynamic currentGap and MIN_GAP strictly
        const center = CANVAS_HEIGHT / 2;

        // Try to keep top/bottom aligned with currentGap around the last center
        const targetTopY = center - terrain.currentGap / 2;
        const targetBottomY = center + terrain.currentGap / 2;
        
        // Softly nudge towards currentGap center if not in Spike mode
        if (!isSpike) {
            topY = Math.max(20, Math.min(targetTopY, topY));
            bottomY = Math.min(CANVAS_HEIGHT - 20, Math.max(targetBottomY, bottomY));
        }

        // ABSOLUTE SAFETY LIMITS
        const minG = Math.max(MIN_GAP, config.minGap);
        topY = Math.max(20, Math.min(CANVAS_HEIGHT - minG - 20, topY));
        bottomY = Math.min(CANVAS_HEIGHT - 20, Math.max(topY + minG, bottomY));

        terrain.points.push({ x: nextX, topY, bottomY, isSpike });
    }
}

function drawTerrain() {
    ctx.save();
    ctx.translate(-cameraX, 0);
    
    const config = STAGES[stage];
    
    // Draw Top Terrain
    ctx.beginPath();
    ctx.moveTo(terrain.points[0].x, 0);
    for (let p of terrain.points) {
        ctx.lineTo(p.x, p.topY);
    }
    ctx.lineTo(terrain.points[terrain.points.length-1].x, 0);
    ctx.closePath();
    ctx.fillStyle = config.color;
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Draw Bottom Terrain
    ctx.beginPath();
    ctx.moveTo(terrain.points[0].x, CANVAS_HEIGHT);
    for (let p of terrain.points) {
        ctx.lineTo(p.x, p.bottomY);
    }
    ctx.lineTo(terrain.points[terrain.points.length-1].x, CANVAS_HEIGHT);
    ctx.closePath();
    ctx.fillStyle = config.color;
    ctx.fill();
    ctx.stroke();

    ctx.restore();
}

// --- PLAYER ---
const player = {
    x: 100,
    y: CANVAS_HEIGHT / 2,
    vx: 0,
    vy: 0,
    speed: 4.5,
    width: SHIP_WIDTH,
    height: SHIP_HEIGHT,
    bombTimer: 0,
    
    update() {
        if (keys['ArrowUp'] || keys['KeyW']) this.y -= this.speed;
        if (keys['ArrowDown'] || keys['KeyS']) this.y += this.speed;
        if (keys['ArrowLeft'] || keys['KeyA']) this.x -= this.speed;
        if (keys['ArrowRight'] || keys['KeyD']) this.x += this.speed;
        
        // Shooting
        const fireRate = powerWeaponTimer > 0 ? 5 : 10;
        if (keys['Space'] && frames % fireRate === 0) {
            if (powerWeaponTimer > 0) {
                // Triple Spread
                lasers.push({ x: this.x + this.width, y: this.y + this.height/2, vx: 10.8, vy: 0, power: true });
                lasers.push({ x: this.x + this.width, y: this.y + this.height/2, vx: 10.8, vy: -2.7, power: true });
                lasers.push({ x: this.x + this.width, y: this.y + this.height/2, vx: 10.8, vy: 2.7, power: true });
            } else {
                lasers.push({ x: this.x + this.width, y: this.y + this.height/2, vx: 10.8, vy: 0 });
            }
            playSound(440, 0.1, 'sawtooth', 200);
        }
        if (this.bombTimer > 0) this.bombTimer--;
        if ((keys['ShiftLeft'] || keys['ShiftRight'] || keys['KeyB']) && this.bombTimer <= 0) {
            bombs.push({ x: this.x + this.width/2, y: this.y + this.height, vx: 1.8, vy: 0, g: 0.135 });
            playSound(150, 0.2, 'triangle', -50);
            this.bombTimer = 30; // 0.5s cooldown at 60fps
        }

        const margin = 20;
        if (this.x < cameraX + margin) this.x = cameraX + margin;
        if (this.x > cameraX + CANVAS_WIDTH - this.width - margin) this.x = cameraX + CANVAS_WIDTH - this.width - margin;
        
        // Vertical bounds (screen strictly, collision handled separately)
        if (this.y < 0) this.y = 0;
        if (this.y > CANVAS_HEIGHT - this.height) this.y = CANVAS_HEIGHT - this.height;
    },

    draw() {
        if (invulnerableFrames > 0 && frames % 10 < 5) {
            // Optional: Draw a "ghost" of the ship or just the shield
        }

        // --- SHIELD EFFECT ---
        if (invulnerableFrames > 0) {
            ctx.save();
            ctx.translate(this.x - cameraX + this.width/2, this.y + this.height/2);
            
            // Pulsate
            const pulse = 1 + Math.sin(frames / 5) * 0.1;
            const radius = Math.max(this.width, this.height) * 0.8 * pulse;
            
            // Outer glow
            const gradient = ctx.createRadialGradient(0, 0, radius * 0.5, 0, 0, radius);
            gradient.addColorStop(0, 'rgba(0, 200, 255, 0)');
            gradient.addColorStop(0.8, 'rgba(0, 220, 255, 0.2)');
            gradient.addColorStop(1, 'rgba(255, 255, 255, 0.4)');
            
            ctx.fillStyle = gradient;
            ctx.beginPath();
            ctx.arc(0, 0, radius, 0, Math.PI * 2);
            ctx.fill();
            
            // Ring
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
            ctx.lineWidth = 2;
            ctx.stroke();
            
            ctx.restore();
        }

        ctx.save();
        ctx.translate(this.x - cameraX, this.y);
        
        // Draw futuristic ship
        ctx.fillStyle = '#0ff';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(this.width, this.height/2);
        ctx.lineTo(0, this.height);
        ctx.lineTo(this.width * 0.2, this.height/2);
        ctx.closePath();
        ctx.fill();
        
        // Cockpit
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.ellipse(this.width*0.4, this.height/2, 10, 4, 0, 0, Math.PI*2);
        ctx.fill();
        
        // Engine glow
        ctx.shadowBlur = 10;
        ctx.shadowColor = '#f0f';
        ctx.fillStyle = '#f0f';
        ctx.fillRect(-5, 5, 5, this.height-10);
        
        ctx.restore();
    }
};

// --- GAME LOOP ---
function loop() {
    if (gameState !== 'PLAYING') return;

    // Clear
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    
    // Screen Shake
    ctx.save();
    if (shake > 0) {
        ctx.translate(Math.random() * shake - shake/2, Math.random() * shake - shake/2);
        shake *= 0.9;
    }

    // Draw Stars (Parallax)
    drawStars();

    // Scroll
    cameraX += SCROLL_SPEED;
    stageX += SCROLL_SPEED;
    player.x += SCROLL_SPEED;

    // Stage Transition Logic
    if (stageX > STAGE_LENGTH && stage < 5) {
        stage++;
        stageX = 0;
        document.getElementById('stage-info').innerText = `STAGE ${stage}: ${STAGES[stage].name}`;
        playSound(600, 0.5, 'sine', 400);
        
        // Reset gap logic for new stage
        terrain.currentGap = STAGES[stage].maxGap;
        terrain.gapTarget = STAGES[stage].maxGap;
        
        if (stage === 5) spawnBoss();
    }

    // Update
    updateTerrain();
    player.update();
    updateEntities();
    if (boss) updateBoss();
    
    // Collision
    checkCollisions();

    // Draw
    drawTerrain();
    drawEntities();
    if (boss) drawBoss();
    player.draw();
    drawParticles();
    
    ctx.restore();

    // UI Update
    updateUI();
    if (invulnerableFrames > 0) invulnerableFrames--;
    if (powerWeaponTimer > 0) powerWeaponTimer--;

    frames++;
    requestAnimationFrame(loop);
}

function updateEntities() {
    // Lasers
    for (let i = lasers.length - 1; i >= 0; i--) {
        lasers[i].x += lasers[i].vx;
        if (lasers[i].vy) lasers[i].y += lasers[i].vy;
        if (lasers[i].x > cameraX + CANVAS_WIDTH) lasers.splice(i, 1);
    }

    // Bombs
    for (let i = bombs.length - 1; i >= 0; i--) {
        bombs[i].vy += bombs[i].g;
        bombs[i].x += bombs[i].vx;
        bombs[i].y += bombs[i].vy;
        if (bombs[i].y > CANVAS_HEIGHT) bombs.splice(i, 1);
    }

    // Spawn Enemies periodically on terrain
    if (frames % 60 === 0 && !boss) {
        const lastP = terrain.points[terrain.points.length - 1];
        if (!lastP.isSpike) {
            const randomVal = Math.random();
            
            // Aerial Enemies
            if (randomVal > 0.8) {
                enemies.push(createJet(lastP.x));
            } else if (randomVal > 0.7 && stage >= 3) {
                enemies.push(createHeli(lastP.x));
            } else if (stage === 2 && randomVal > 0.6) {
                enemies.push(createUFO(lastP.x));
            }
            
            // Ground Enemies
            if (randomVal < 0.6) {
                const type = randomVal > 0.3 ? 'rocket' : 'fuel';
                enemies.push({
                    type,
                    x: lastP.x,
                    y: lastP.bottomY,
                    width: 20,
                    height: 30,
                    hp: 1,
                    launched: false,
                    speed: type === 'rocket' ? -2 : 0
                });
            }
        }
    }

    // Update Enemies
    for (let i = enemies.length - 1; i >= 0; i--) {
        const e = enemies[i];
        if (e.type === 'rocket') {
            if (!e.launched && player.x > e.x - 300) {
                e.launched = true;
                e.vy = -5.4;
            }
            if (e.launched) e.y += e.vy;
        } else if (e.type === 'ufo') {
            e.x -= 2.7;
            e.y += Math.sin(frames / 10) * 4.5;
            // Terrain avoidance
            const bounds = getTerrainSafeZone(e.x);
            e.y = Math.max(bounds.top + 20, Math.min(bounds.bottom - 20, e.y));
        } else if (e.type === 'jet') {
            e.x -= 4.5;
            // Terrain avoidance
            const bounds = getTerrainSafeZone(e.x);
            e.y = Math.max(bounds.top + 20, Math.min(bounds.bottom - 20, e.y));
            
            if (frames % 120 === 0 && e.x < cameraX + CANVAS_WIDTH) {
                enemies.push(createBullet(e.x, e.y, -7.2, 0));
                playSound(200, 0.1, 'sawtooth');
            }
        } else if (e.type === 'heli') {
            e.x -= 1.8;
            e.y += Math.sin(frames / 20) * 2.7;
            // Terrain avoidance
            const bounds = getTerrainSafeZone(e.x);
            e.y = Math.max(bounds.top + 20, Math.min(bounds.bottom - 20, e.y));

            if (frames % 150 === 0 && e.x < cameraX + CANVAS_WIDTH) {
                const angle = Math.atan2(player.y - e.y, player.x - e.x);
                enemies.push(createBullet(e.x, e.y, Math.cos(angle) * 3.6, Math.sin(angle) * 3.6));
                playSound(300, 0.1, 'sine');
            }
        } else if (e.type === 'bullet') {
            e.x += e.vx;
            e.y += e.vy;
        }
        
        // Remove off-screen
        if (e.x < cameraX - 200 || e.x > cameraX + CANVAS_WIDTH + 500) enemies.splice(i, 1);
    }
    
    // Bonuses
    for (let i = bonuses.length - 1; i >= 0; i--) {
        const b = bonuses[i];
        b.x += 1.98; // Drift slowly right in world (much slower left on screen)
        b.y += Math.sin(frames / 20) * 0.45; // Float vertically
        if (b.x < cameraX - 50) bonuses.splice(i, 1);
    }
    
    // Particles
    for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.alpha -= 0.02;
        if (p.alpha <= 0) particles.splice(i, 1);
    }
}

function drawEntities() {
    ctx.save();
    ctx.translate(-cameraX, 0);

    // Lasers
    ctx.fillStyle = '#ff0';
    for (let l of lasers) {
        ctx.fillRect(l.x, l.y - 2, 15, 4);
    }

    // Bombs
    ctx.fillStyle = '#f0f';
    for (let b of bombs) {
        ctx.beginPath();
        ctx.arc(b.x, b.y, 5, 0, Math.PI * 2);
        ctx.fill();
    }

    // Enemies
    for (let e of enemies) {
        if (e.type === 'rocket') {
            ctx.fillStyle = '#f00';
            ctx.fillRect(e.x - 10, e.y - 30, 20, 30);
            ctx.fillStyle = '#fff';
            ctx.fillRect(e.x - 5, e.y - 35, 10, 5); 
        } else if (e.type === 'fuel') {
            ctx.fillStyle = '#0f0';
            ctx.fillRect(e.x - 15, e.y - 25, 30, 25);
            ctx.fillStyle = '#000';
            ctx.font = '10px Arial';
            ctx.fillText('FUEL', e.x - 13, e.y - 10);
        } else if (e.type === 'jet') {
            ctx.fillStyle = '#aaa';
            ctx.beginPath();
            ctx.moveTo(e.x + 25, e.y);
            ctx.lineTo(e.x - 25, e.y - 10);
            ctx.lineTo(e.x - 20, e.y);
            ctx.lineTo(e.x - 25, e.y + 10);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = '#f00'; // Thruster
            ctx.fillRect(e.x + 20, e.y - 5, 5, 10);
        } else if (e.type === 'heli') {
            ctx.fillStyle = '#555';
            ctx.fillRect(e.x - 20, e.y - 15, 40, 20); // Body
            ctx.fillRect(e.x - 10, e.y - 20, 20, 5); // Hub
            ctx.fillStyle = '#888';
            ctx.fillRect(e.x - 30, e.y - 22, 60, 2); // Blades
            ctx.fillStyle = '#0ff';
            ctx.fillRect(e.x + 10, e.y - 10, 10, 8); // Window
        } else if (e.type === 'bullet') {
            ctx.fillStyle = '#ff0';
            ctx.beginPath();
            ctx.arc(e.x, e.y, 5, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    // Bonuses
    for (let b of bonuses) {
        let color, label;
        switch(b.type) {
            case 'life': color = '#0f0'; label = 'L'; break;
            case 'fuel': color = '#0ff'; label = 'F'; break;
            case 'shield': color = '#ff0'; label = 'S'; break;
            case 'power': color = '#f0f'; label = 'P'; break;
        }
        ctx.fillStyle = color;
        ctx.fillRect(b.x - 15, b.y - 15, 30, 30);
        ctx.strokeStyle = '#fff';
        ctx.strokeRect(b.x - 15, b.y - 15, 30, 30);
        ctx.fillStyle = '#000';
        ctx.font = 'bold 16px Arial';
        ctx.fillText(label, b.x - 6, b.y + 7);
    }

    ctx.restore();
}

function drawParticles() {
    ctx.save();
    ctx.translate(-cameraX, 0);
    for (let p of particles) {
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x, p.y, p.size, p.size);
    }
    ctx.restore();
}

function createExplosion(x, y, color) {
    shake = 10;
    for (let i = 0; i < 15; i++) {
        particles.push({
            x, y,
            vx: randomRange(-2.7, 2.7),
            vy: randomRange(-2.7, 2.7),
            size: randomRange(2, 6),
            color: color || '#ff0',
            alpha: 1
        });
    }
    playSound(100, 0.3, 'sawtooth', -50);
}

function checkCollisions() {
    // 1. Player vs Terrain (already handled, but let's centralize)
    checkTerrainCollision();

    // 2. Weapons vs Enemies
    for (let i = enemies.length - 1; i >= 0; i--) {
        const e = enemies[i];
        const ex = e.x - 15; // Rough hitboxes
        const ey = e.y - 30;
        const ew = 30;
        const eh = 30;

        // Lasers
        for (let j = lasers.length - 1; j >= 0; j--) {
            const l = lasers[j];
            if (l.x > ex && l.x < ex + ew && l.y > ey && l.y < ey + eh) {
                destroyEnemy(i, e);
                lasers.splice(j, 1);
                break;
            }
        }

        // Bombs
        if (enemies[i]) { 
            for (let j = bombs.length - 1; j >= 0; j--) {
                const b = bombs[j];
                if (b.x > ex && b.x < ex + ew && b.y > ey && b.y < ey + eh) {
                    destroyEnemy(i, e);
                    bombs.splice(j, 1);
                    break;
                }
            }
        }
    }

    // 2.2 Player vs Bonus
    for (let i = bonuses.length - 1; i >= 0; i--) {
        const b = bonuses[i];
        if (rectIntersect(player.x, player.y, player.width, player.height, b.x - 15, b.y - 15, 30, 30)) {
            collectBonus(b);
            bonuses.splice(i, 1);
        }
    }

    // 2.5 Boss Collision
    if (boss) {
        const checkHit = (projArray) => {
            for (let i = projArray.length - 1; i >= 0; i--) {
                const p = projArray[i];
                for (let part of boss.parts) {
                    if (!part.destroyed) {
                        const bx = boss.x + part.relativeX;
                        const by = boss.y + part.relativeY;
                        if (p.x > bx && p.x < bx + part.w && p.y > by && p.y < by + part.h) {
                            if (part.name !== 'core' || part.vulnerable) {
                                part.hp--;
                                projArray.splice(i, 1);
                                if (part.hp <= 0) {
                                    part.destroyed = true;
                                    createExplosion(bx + part.w/2, by + part.h/2, '#fff');
                                    score += 500;
                                    if (part.name === 'core') winGame();
                                }
                                break;
                            } else {
                                // Hit invulnerable core, just remove bullet
                                projArray.splice(i, 1);
                                break;
                            }
                        }
                    }
                }
            }
        };
        checkHit(lasers);
        checkHit(bombs);
    }
    
    // 3. Player vs Enemies
    if (invulnerableFrames > 0) return;

    for (let i = enemies.length - 1; i >= 0; i--) {
        const e = enemies[i];
        const ew = e.width || 20;
        const eh = e.height || 20;
        const ex = e.x - ew/2;
        const ey = e.y - eh;
        
        if (rectIntersect(player.x, player.y, player.width, player.height, ex, ey, ew, eh)) {
            gameOver();
        }
    }
}

function winGame() {
    createExplosion(boss.x + 50, boss.y, '#fff');
    createExplosion(boss.x, boss.y + 50, '#fff');
    createExplosion(boss.x - 50, boss.y, '#fff');
    setTimeout(() => {
        score += 5000;
        // Loop back to stage 1 with more speed?
        stage = 1;
        stageX = 0;
        boss = null;
        document.getElementById('stage-info').innerText = `LOOPING! STAGE 1: ${STAGES[stage].name}`;
        playSound(800, 1, 'sine', 200);
    }, 1000);
}

function destroyEnemy(index, e) {
    if (e.type === 'fuel') {
        fuel = Math.min(100, fuel + 20);
        score += 150;
    } else {
        score += 100;
        // Chance to drop bonus (15%)
        if (Math.random() < 0.15) {
            spawnBonus(e.x, e.y);
        }
    }
    createExplosion(e.x, e.y - 15, e.type === 'fuel' ? '#0f0' : '#f00');
    enemies.splice(index, 1);
}

function spawnBonus(x, y) {
    const types = ['life', 'fuel', 'shield', 'power'];
    const type = types[Math.floor(Math.random() * types.length)];
    
    // Find terrain height at x to ensure bonus is in "open air"
    const bounds = getTerrainSafeZone(x);
    const safeY = Math.max(bounds.top + 40, Math.min(bounds.bottom - 40, y));
    
    bonuses.push({ x, y: safeY, type });
}

function getTerrainSafeZone(x) {
    for (let i = 0; i < terrain.points.length - 1; i++) {
        const p1 = terrain.points[i];
        const p2 = terrain.points[i+1];
        if (x >= p1.x && x <= p2.x) {
            const t = (x - p1.x) / (p2.x - p1.x);
            return {
                top: p1.topY + (p2.topY - p1.topY) * t,
                bottom: p1.bottomY + (p2.bottomY - p1.bottomY) * t
            };
        }
    }
    return { top: 0, bottom: CANVAS_HEIGHT };
}

function collectBonus(b) {
    playSound(800, 0.3, 'sine', 400);
    switch (b.type) {
        case 'life': lives = Math.min(5, lives + 1); break;
        case 'fuel': fuel = 100; break;
        case 'shield': invulnerableFrames = 300; break; // 5s at 60fps
        case 'power': powerWeaponTimer = 300; break; // 5s at 60fps
    }
}

function rectIntersect(x1, y1, w1, h1, x2, y2, w2, h2) {
    return x2 < x1 + w1 && x2 + w2 > x1 && y2 < y1 + h1 && y2 + h2 > y1;
}

// --- BOSS LOGIC ---
function spawnBoss() {
    boss = {
        x: cameraX + CANVAS_WIDTH + 200,
        y: CANVAS_HEIGHT / 2,
        width: 150,
        height: 200,
        parts: [
            { name: 'top-pod', hp: 5, relativeX: 0, relativeY: -80, w: 40, h: 40, destroyed: false },
            { name: 'bottom-pod', hp: 5, relativeX: 0, relativeY: 40, w: 40, h: 40, destroyed: false },
            { name: 'core', hp: 10, relativeX: 40, relativeY: -30, w: 60, h: 60, destroyed: false, vulnerable: false }
        ],
        targetY: CANVAS_HEIGHT / 2,
        shootTimer: 0
    };
}

function updateBoss() {
    // Lock to right side of screen
    const targetX = cameraX + CANVAS_WIDTH - 200;
    if (boss.x > targetX) {
        boss.x -= 2.7; // Fast entrance
    } else {
        boss.x = targetX; // Lock position
    }

    // Hover movement
    boss.y = CANVAS_HEIGHT / 2 + Math.sin(frames / 30) * 80;
    
    // Shooting logic
    boss.shootTimer++;
    if (boss.shootTimer % 60 === 0) {
        boss.parts.forEach(p => {
            if (!p.destroyed && p.name !== 'core') {
                const angle = Math.atan2(player.y - (boss.y + p.relativeY), player.x - boss.x);
                enemies.push(createBullet(boss.x + p.relativeX, boss.y + p.relativeY, Math.cos(angle) * 4, Math.sin(angle) * 4));
            }
        });
    }

    // Core is always vulnerable now
    boss.parts.find(p => p.name === 'core').vulnerable = true;
}

function drawBoss() {
    ctx.save();
    ctx.translate(boss.x - cameraX, boss.y);
    
    // Main Body
    ctx.fillStyle = '#444';
    ctx.fillRect(0, -60, 40, 120);
    
    boss.parts.forEach(p => {
        if (!p.destroyed) {
            ctx.fillStyle = p.name === 'core' 
                ? (p.vulnerable ? (frames % 10 < 5 ? '#f00' : '#ff0') : '#550') 
                : '#f00';
            ctx.fillRect(p.relativeX, p.relativeY, p.w, p.h);
            ctx.strokeStyle = '#fff';
            ctx.strokeRect(p.relativeX, p.relativeY, p.w, p.h);
        }
    });

    ctx.restore();
}

function createJet(x) {
    return {
        type: 'jet',
        x,
        y: randomRange(50, CANVAS_HEIGHT - 300),
        width: 50,
        height: 20,
        hp: 1
    };
}

function createHeli(x) {
    return {
        type: 'heli',
        x,
        y: randomRange(50, CANVAS_HEIGHT - 300),
        width: 40,
        height: 30,
        hp: 2
    };
}

function createBullet(x, y, vx, vy) {
    return {
        type: 'bullet',
        x,
        y,
        vx,
        vy,
        width: 10,
        height: 10
    };
}

function createUFO(x) {
    return {
        type: 'ufo',
        x,
        y: randomRange(100, CANVAS_HEIGHT - 100),
        width: 40,
        height: 20,
        hp: 1
    };
}

// Starfield data
let stars = [];
for(let i=0; i<100; i++) {
    stars.push({
        x: Math.random() * CANVAS_WIDTH,
        y: Math.random() * CANVAS_HEIGHT,
        size: Math.random() * 2,
        speed: Math.random() * 0.5 + 0.1
    });
}

function drawStars() {
    ctx.fillStyle = "#fff";
    for(let s of stars) {
        let x = (s.x - cameraX * s.speed) % CANVAS_WIDTH;
        if (x < 0) x += CANVAS_WIDTH;
        ctx.fillRect(x, s.y, s.size, s.size);
    }
}

function checkTerrainCollision() {
    if (invulnerableFrames > 0) return;
    const margin = 5;
    const pointsToCheck = [
        { x: player.x, y: player.y },
        { x: player.x + player.width, y: player.y },
        { x: player.x, y: player.y + player.height },
        { x: player.x + player.width, y: player.y + player.height }
    ];

    for (let pt of pointsToCheck) {
        // Find segment
        for (let i = 0; i < terrain.points.length - 1; i++) {
            const p1 = terrain.points[i];
            const p2 = terrain.points[i+1];
            if (pt.x >= p1.x && pt.x <= p2.x) {
                const t = (pt.x - p1.x) / (p2.x - p1.x);
                const ty = p1.topY + (p2.topY - p1.topY) * t;
                const by = p1.bottomY + (p2.bottomY - p1.bottomY) * t;
                if (pt.y < ty || pt.y > by) {
                    gameOver();
                    return;
                }
            }
        }
    }
}

function updateUI() {
    document.getElementById('score').innerText = score.toString().padStart(6, '0');
    document.getElementById('high-score').innerText = highScore.toString().padStart(6, '0');
    document.getElementById('lives-display').innerText = '🚀'.repeat(lives);

    // Fuel logic
    fuel -= 0.025;
    if (fuel <= 0) {
        fuel = 0;
        gameOver();
    }
    document.getElementById('fuel-bar').style.width = `${fuel}%`;
    if (fuel < 20) {
        document.getElementById('fuel-bar').style.background = 'red';
    } else {
        document.getElementById('fuel-bar').style.background = 'linear-gradient(90deg, #f00 0%, #ff0 50%, #0f0 100%)';
    }
}

function gameOver() {
    if (lives > 1) {
        lives--;
        createExplosion(player.x, player.y, '#0ff');
        player.x = cameraX + 100;
        player.y = CANVAS_HEIGHT / 2;
        invulnerableFrames = 120; // ~2 seconds of invulnerability
        playSound(100, 0.5, 'sawtooth');
        return;
    }

    lives = 0;
    gameState = 'GAMEOVER';
    if (score > highScore) {
        highScore = score;
        localStorage.setItem('scramble_highScore', highScore);
    }
    document.getElementById('final-score').innerText = `SCORE: ${score.toString().padStart(6, '0')}`;
    document.getElementById('game-over-screen').classList.remove('hidden');
}

function startMission() {
    gameState = 'PLAYING';
    score = 0;
    fuel = 100;
    lives = 3;
    invulnerableFrames = 0;
    powerWeaponTimer = 0;
    player.bombTimer = 0;
    stage = 1;
    cameraX = 0;
    stageX = 0;
    player.x = 100;
    player.y = CANVAS_HEIGHT / 2;
    lasers = [];
    bombs = [];
    enemies = [];
    particles = [];
    initTerrain();
    document.getElementById('stage-info').innerText = `STAGE ${stage}: ${STAGES[stage].name}`;
    document.getElementById('start-screen').classList.add('hidden');
    document.getElementById('game-over-screen').classList.add('hidden');
    requestAnimationFrame(loop);
}

document.getElementById('start-button').addEventListener('click', startMission);
document.getElementById('restart-button').addEventListener('click', startMission);

// Initial call to hide UI properly
updateUI();
