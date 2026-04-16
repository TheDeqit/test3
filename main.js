document.addEventListener('DOMContentLoaded', () => {
    // UI Elements
    const grindSizeInput = document.getElementById('grind-size');
    const coffeeMassInput = document.getElementById('coffee-mass');
    const waterTempInput = document.getElementById('water-temp');
    const pourRateInput = document.getElementById('pour-rate');
    
    // Displays
    const grindVal = document.getElementById('grind-val');
    const massVal = document.getElementById('mass-val');
    const tempVal = document.getElementById('temp-val');
    const rateVal = document.getElementById('rate-val');

    const liveFlow = document.getElementById('live-flow');
    const liveVol = document.getElementById('live-vol');
    const liveTemp = document.getElementById('live-temp');

    // Action Buttons
    const startBtn = document.getElementById('start-btn');
    const resetBtn = document.getElementById('reset-btn');

    // SVG Elements
    const waterLevelPolygon = document.getElementById('water-level');
    const pourStreamRect = document.getElementById('pour-stream');
    const cupLiquidPath = document.getElementById('cup-liquid');
    const dripStreamRect = document.getElementById('drip-stream');

    // Update UI numbers on input
    const updateInputs = () => {
        grindVal.innerText = grindSizeInput.value;
        massVal.innerText = coffeeMassInput.value;
        tempVal.innerText = waterTempInput.value;
        rateVal.innerText = pourRateInput.value;
    };
    
    grindSizeInput.addEventListener('input', updateInputs);
    coffeeMassInput.addEventListener('input', updateInputs);
    waterTempInput.addEventListener('input', updateInputs);
    pourRateInput.addEventListener('input', updateInputs);

    // Simulation Config
    const physics = new V60Physics();
    let isRunning = false;
    let sequenceTime = 0; // seconds
    let lastTime = 0;
    let animFrameId = null;

    // Charts
    const tempCtx = document.getElementById('tempChart').getContext('2d');
    const flowCtx = document.getElementById('flowChart').getContext('2d');
    
    Chart.defaults.color = '#8b8b9d';
    Chart.defaults.font.family = 'Outfit';

    const tempChart = new Chart(tempCtx, {
        type: 'line',
        data: {
            labels: [],
            datasets: [{
                label: 'Slurry Temp (°C)',
                data: [],
                borderColor: '#ef476f',
                tension: 0.2,
                pointRadius: 0
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            scales: {
                y: { min: 20, max: 100, title: { display: true, text: 'Temp (°C)' } },
                x: { title: { display: true, text: 'Time (s)' } }
            }
        }
    });

    const flowChart = new Chart(flowCtx, {
        type: 'line',
        data: {
            labels: [],
            datasets: [{
                label: 'Flow Rate (ml/s)',
                data: [],
                borderColor: '#118ab2',
                tension: 0.2,
                pointRadius: 0,
                yAxisID: 'y'
            }, {
                label: 'Cup Volume (ml)',
                data: [],
                borderColor: '#06d6a0',
                tension: 0.2,
                pointRadius: 0,
                yAxisID: 'y1'
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            scales: {
                y: { type: 'linear', display: true, position: 'left', min: 0, max: 15, title: {display: true, text:'Flow (ml/s)'} },
                y1: { type: 'linear', display: true, position: 'right', min: 0, max: 260, grid: { drawOnChartArea: false }, title: {display: true, text:'Extracted (ml)'} },
                x: { title: { display: true, text: 'Time (s)' } }
            }
        }
    });

    function getPourRate(time) {
        // Brew sequence
        // 0-x: Bloom 50ml
        // x-x+20: pause
        // x+20 - y: Pour 2 100ml
        // pause 20s
        // Pour 3 100ml
        
        const rate = parseFloat(pourRateInput.value);
        const pour1Time = 50 / rate;
        const pause1End = pour1Time + 20;
        
        const pour2Time = 100 / rate;
        const pour2End = pause1End + pour2Time;
        const pause2End = pour2End + 20;
        
        const pour3Time = 100 / rate;
        const pour3End = pause2End + pour3Time;

        if (time < pour1Time) return rate;
        if (time >= pour1Time && time < pause1End) return 0;
        if (time >= pause1End && time < pour2End) return rate;
        if (time >= pour2End && time < pause2End) return 0;
        if (time >= pause2End && time < pour3End) return rate;
        return 0; // finished pouring
    }

    // Animation Loop
    function loop(timestamp) {
        if (!isRunning) return;
        
        if (!lastTime) lastTime = timestamp;
        
        // We will speed up the simulation slightly to make it watchable, e.g. 5x timescale
        const dtReal = (timestamp - lastTime) / 1000;
        const timeScale = 2.0; 
        const dt = dtReal * timeScale;
        
        if (dt > 0.001) {
            sequenceTime += dt;
            const currentPour = getPourRate(sequenceTime);
            physics.tick(dt, currentPour);
            
            updateVisuals(currentPour);
            updateCharts();
            lastTime = timestamp;
        }

        // Stop if simulation is taking too long or finished draining fully, but wait at least until pours finish
        const pourRate = parseFloat(pourRateInput.value);
        const totalSimTime = (250 / pourRate) + 40; // minimum time for sequence
        
        if (sequenceTime > totalSimTime && physics.currentFlowRate < 0.1 && physics.volumeWaterBed < (physics.coffeeMass * 2.1)) {
            isRunning = false;
            startBtn.innerText = "Simulation Complete";
            startBtn.disabled = false;
        } else {
            animFrameId = requestAnimationFrame(loop);
        }
    }

    function updateVisuals(pourRate) {
        // Live Stat txt
        liveFlow.innerText = physics.currentFlowRate.toFixed(2);
        liveVol.innerText = physics.volumeCup.toFixed(1);
        liveTemp.innerText = physics.slurryTemp.toFixed(1);

        // Water level SVG logic
        // Cone bounds: M 20,50 L 98,150 L 102,150 L 180,50 
        // Water bed max volume logic
        let retained = physics.coffeeMass * 2;
        let freeWater = Math.max(0, physics.volumeWaterBed - retained);
        
        // Max capacity around 250ml
        let fillRatio = Math.min(1, freeWater / 150); 
        
        // At ratio 0: y=140
        // At ratio 1: y=60
        let currentY = 140 - (fillRatio * 80);
        
        // Width at Y:
        // slope = (180-102) / (50-150) = 78 / -100 = -0.78
        // x_right = 102 + (150 - Y)*0.78
        // x_left = 98 - (150 - Y)*0.78
        
        let dx = (150 - currentY) * 0.78;
        let x_right = 102 + dx;
        let x_left = 98 - dx;

        waterLevelPolygon.setAttribute("points", `${x_left},${currentY} ${x_right},${currentY} 102,150 98,150`);

        // Pour Stream
        if (pourRate > 0) {
            pourStreamRect.setAttribute("height", "200");
        } else {
            pourStreamRect.setAttribute("height", "0");
        }

        // Drip Stream
        if (physics.currentFlowRate > 0.1) {
            // Visually scale width based on flow rate loosely
            let w = Math.min(6, Math.max(1, physics.currentFlowRate * 0.8));
            dripStreamRect.setAttribute("width", w);
            dripStreamRect.setAttribute("x", 100 - w/2);
            dripStreamRect.setAttribute("height", "100");
        } else {
            dripStreamRect.setAttribute("height", "0");
        }

        // Cup Liquid
        let cupFill = Math.min(1, physics.volumeCup / 300);
        // transform scale(1, cupFill) translate(0, 250*(1-cupFill)/cupFill)
        // More simply, interpolate the path manually or use scale transform carefully
        // 250 to 300 is the cup rect height
        let topY = 300 - (cupFill * 48); // max fill slightly below rim
        cupLiquidPath.setAttribute("d", `M 62,${topY} C 62,298 138,298 138,${topY} Z`);
        cupLiquidPath.setAttribute("transform", "");
    }

    let lastChartTime = 0;
    function updateCharts() {
        if (sequenceTime - lastChartTime >= 1.0) { // update charts 1x per sim second
            lastChartTime = sequenceTime;
            
            tempChart.data.labels.push(sequenceTime.toFixed(0));
            tempChart.data.datasets[0].data.push(physics.slurryTemp);
            
            flowChart.data.labels.push(sequenceTime.toFixed(0));
            flowChart.data.datasets[0].data.push(physics.currentFlowRate);
            flowChart.data.datasets[1].data.push(physics.volumeCup);

            tempChart.update();
            flowChart.update();
        }
    }

    startBtn.addEventListener('click', () => {
        if (isRunning) return;
        
        sequenceTime = 0;
        lastTime = 0;
        lastChartTime = 0;
        isRunning = true;
        startBtn.innerText = "Brewing...";
        startBtn.disabled = true;

        // Reset charts
        tempChart.data.labels = [];
        tempChart.data.datasets[0].data = [];
        flowChart.data.labels = [];
        flowChart.data.datasets[0].data = [];
        flowChart.data.datasets[1].data = [];

        physics.setup(
            parseFloat(grindSizeInput.value),
            parseFloat(coffeeMassInput.value),
            parseFloat(waterTempInput.value)
        );

        animFrameId = requestAnimationFrame(loop);
    });

    resetBtn.addEventListener('click', () => {
        isRunning = false;
        if (animFrameId) cancelAnimationFrame(animFrameId);
        physics.reset();
        sequenceTime = 0;
        
        updateVisuals(0);
        
        tempChart.data.labels = [];
        tempChart.data.datasets[0].data = [];
        flowChart.data.labels = [];
        flowChart.data.datasets[0].data = [];
        flowChart.data.datasets[1].data = [];
        tempChart.update();
        flowChart.update();

        startBtn.innerText = "Start Simulation";
        startBtn.disabled = false;
    });

    // Init
    updateInputs();
});
