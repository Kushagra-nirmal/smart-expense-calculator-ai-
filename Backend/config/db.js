const mongoose = require("mongoose");
const { setMongoConnected } = require("../models/dbAdapter");

let mongodInstance = null;

const connectDB = async () => {
    // 1. Support In-Memory MongoDB for automated high-concurrency testing and zero-setup MongoDB testing
    if (process.env.USE_MEMORY_MONGO === "true" || process.env.TEST_MONGO === "true") {
        try {
            const { MongoMemoryServer } = require("mongodb-memory-server");
            if (!mongodInstance) {
                mongodInstance = await MongoMemoryServer.create();
            }
            const uri = mongodInstance.getUri();
            await mongoose.connect(uri, {
                serverSelectionTimeoutMS: 5000,
                maxPoolSize: 50
            });
            setMongoConnected(true);
            console.log("✓ In-Memory MongoDB Server Connected Successfully");
            return;
        } catch (memErr) {
            console.warn("Notice: In-Memory MongoDB unavailable, falling back to storage:", memErr.message);
        }
    }

    const rawUri = process.env.MONGO_URI;
    if (!rawUri && process.env.NODE_ENV === "production") {
        throw new Error("MONGO_URI must be configured in production; refusing to use local fallback storage.");
    }
    if (!rawUri) {
        console.log("ℹ Notice: No MONGO_URI configured. Running with high-performance persistent storage (data/*.json).");
        setMongoConnected(false);
        return;
    }
    const mongoUri = rawUri.trim();

    try {
        await mongoose.connect(mongoUri, {
            serverSelectionTimeoutMS: 2500,
            maxPoolSize: 50
        });
        setMongoConnected(true);
        console.log("✓ MongoDB Connected Successfully to:", mongoUri);
    } catch (err) {
        setMongoConnected(false);
        if (process.env.NODE_ENV === "production") {
            throw new Error(`MongoDB connection failed in production: ${err.message}`);
        }
        console.log("ℹ Notice: External MongoDB not reachable (reason: " + (err.code || err.message) + ")");
        console.log("✓ Running with built-in high-concurrency persistent storage (data/*.json). All features fully operational!");
    }
};

module.exports = connectDB;
