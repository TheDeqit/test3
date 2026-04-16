class V60Physics {
    constructor() {
        this.reset();
        
        // General thermodynamic constants
        this.cpWater = 4.186; // J/(g*C)
        this.cpCoffee = 1.4; // J/(g*C)
        this.cpCeramic = 0.85; // J/(g*C) roughly for porcelain/ceramic
        this.massCeramic = 200; // g, effective mass of the V60 taking heat
        
        // Heat transfer coefficients (W/(m^2*K)) - general approximations
        this.hCeramic = 150; // Heat transfer coefficient from slurry to ceramic
        this.hAir = 10; // Heat transfer coefficient from ceramic/slurry to air
        this.ambientTemp = 22; // C
        
        // General dimensions for V60 (02 size approx)
        this.angle = Math.PI / 6; // 30 degrees half-angle (60 deg cone)
    }

    reset() {
        this.massSlurry = 0; // g (includes water + coffee)
        this.volumeWaterBed = 0; // ml
        this.volumeCup = 0; // ml
        this.slurryTemp = 22; // C
        this.ceramicTemp = 22; // C
        this.coffeeMass = 15; // g
        this.currentFlowRate = 0; // ml/s
        this.isBrewing = false;
        
        // Used to track how much of the original coffee mass is still "dry" vs wetted
        this.slurryCp = this.cpCoffee; 
    }

    setup(grindSizeUm, coffeeMassG, waterTempC) {
        this.grindSize = grindSizeUm;
        this.coffeeMass = coffeeMassG;
        this.pourTemp = waterTempC;
        this.slurryTemp = 22; // Start at ambient
        
        // For Kozeny-Carman, permeability k is proportional to d^2 * phi^3 / (1 - phi)^2
        // We'll use a lumped coefficient C to tune it to realistic flow rates (1-5 ml/s)
        const d_mm = this.grindSize / 1000;
        const porosity = 0.5; // typical assumed porosity
        const kc_term = (Math.pow(d_mm, 2) * Math.pow(porosity, 3)) / Math.pow(1 - porosity, 2);
        
        // Tuning parameter to get realistic flow rate. 
        // We want a rate of ~3ml/s for 600um.
        // For 600um: d=0.6, kc_term = 0.36 * 0.125 / 0.25 = 0.18
        this.permeabilityCoeff = kc_term * 0.15; 
    }

    // Call this repeatedly with small dt (e.g., 0.05 seconds)
    tick(dt, pourRate) {
        if (this.coffeeMass === 0) return;

        // 1. Add poured water to the slurry
        if (pourRate > 0) {
            let addedMass = pourRate * dt;
            let addedHeatCapacity = addedMass * this.cpWater;
            
            // Heat capacity of existing slurry
            let currentSlurryCapacity = (this.coffeeMass * this.cpCoffee) + (this.volumeWaterBed * this.cpWater);
            
            if (currentSlurryCapacity === 0 && addedMass > 0) {
                // First drop hits the coffee
                this.slurryTemp = this.ambientTemp; 
                currentSlurryCapacity = this.coffeeMass * this.cpCoffee;
            }

            // Mix temperatures
            this.slurryTemp = ((currentSlurryCapacity * this.slurryTemp) + (addedHeatCapacity * this.pourTemp)) / 
                              (currentSlurryCapacity + addedHeatCapacity);
            
            this.volumeWaterBed += addedMass;
        }

        // Calculate surface areas based on cone geometry V = 1/3 * pi * r^2 * h
        // r = h * tan(angle).  V = 1/3 * pi * h^3 * tan^2(angle)
        // h = (3 * V / (pi * tan^2(angle)))^(1/3)
        // Note: Total volume in cone includes coffee mass + water volume
        let totalVolume = (this.coffeeMass / 0.4) + this.volumeWaterBed; // rough bulk density 0.4 g/ml
        let height = Math.pow((3 * totalVolume) / (Math.PI * Math.pow(Math.tan(this.angle), 2)), 1/3); // cm if volume is in cm3 (ml)
        height = height / 100; // convert to m
        
        let areaContact = Math.PI * (height * Math.tan(this.angle)) * Math.sqrt(Math.pow(height, 2) + Math.pow(height * Math.tan(this.angle), 2)); // m^2

        // 2. Heat transfer from slurry to ceramic cone
        if (this.volumeWaterBed > 0) {
            let heatTransferToCeramic = this.hCeramic * areaContact * (this.slurryTemp - this.ceramicTemp) * dt; // Joules
            
            let slurryCap = (this.coffeeMass * this.cpCoffee) + (this.volumeWaterBed * this.cpWater);
            let ceramicCap = this.massCeramic * this.cpCeramic;
            
            this.slurryTemp -= heatTransferToCeramic / slurryCap;
            this.ceramicTemp += heatTransferToCeramic / ceramicCap;

            // Heat loss from ceramic to room
            let heatLostCeramicToAir = this.hAir * areaContact * 1.5 * (this.ceramicTemp - this.ambientTemp) * dt; // Outer area is roughly 1.5x inner
            this.ceramicTemp -= heatLostCeramicToAir / ceramicCap;
            
            // Heat loss from slurry top to room
            let rTop = height * Math.tan(this.angle);
            let areaTop = Math.PI * Math.pow(rTop, 2);
            let heatLostSlurryToAir = this.hAir * areaTop * (this.slurryTemp - this.ambientTemp) * dt;
            this.slurryTemp -= heatLostSlurryToAir / slurryCap;
        }

        // 3. Percolation via Modified Kozeny-Carman 
        // Flow rate Q = k * Area / viscosity * (Pressure Head / Bed Depth)
        // Simplified: Flow Rate is proportional to volume (head) and permeability
        // We ensure we don't drain more than what's available
        if (this.volumeWaterBed > 0) {
            // As water volume increases, hydraulic head increases.
            let headPressure = height; // meters
            
            // Assume the bottom hole resistance and bed resistance combine
            let flowRate = this.permeabilityCoeff * (headPressure * 100) * 10; // dt in ml/s, scaled up conceptually
            
            // Cap flow rate so it doesn't drain instantly if grind is huge, nor slower than absolute minimum drip
            flowRate = Math.min(flowRate, this.volumeWaterBed / dt);
            
            // Retained water (coffee grounds absorb ~2x their weight in water)
            let maxRetainedWater = this.coffeeMass * 2.0;
            if (this.volumeWaterBed - (flowRate * dt) < maxRetainedWater && pourRate === 0) {
                // Only drain free water. If we hit the retained water limit, flow drops to 0
                let availableToDrain = this.volumeWaterBed - maxRetainedWater;
                if (availableToDrain > 0) {
                   flowRate = Math.min(flowRate, availableToDrain / dt);
                } else {
                   flowRate = 0;
                }
            }

            this.currentFlowRate = flowRate;
            let drained = flowRate * dt;
            this.volumeWaterBed -= drained;
            this.volumeCup += drained;
        } else {
            this.currentFlowRate = 0;
        }
    }
}
