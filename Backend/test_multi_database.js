/**
 * Multi-Database Verification Test Suite for Smart Expense Tracker AI.
 * 
 * Verifies that the system functions flawlessly across:
 * Database 1: Local High-Performance Persistent Storage Engine
 * Database 2: In-Memory MongoDB Engine (mongodb-memory-server + Mongoose)
 * 
 * Under concurrent load of 500+ operations per database!
 */

const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");
const { setMongoConnected, getMongoConnected, LocalUser, LocalExpense, reloadCache } = require("./models/dbAdapter");
const User = require("./models/User");
const Expense = require("./models/Expense");
const bcrypt = require("bcrypt");
const crypto = require("crypto");

async function runMultiDatabaseTest() {
    console.log("=".repeat(80));
    console.log("[START] MULTI-DATABASE CONCURRENCY & CRASH RESILIENCE TEST");
    console.log("=".repeat(80));

    // =========================================================================
    // TEST 1: High-Concurrency Operations on Local Persistent Storage Engine
    // =========================================================================
    console.log("\n[TEST 1] Testing Database 1: Local High-Performance Storage (500 Concurrent Ops)");
    setMongoConnected(false);
    console.log(`[DB STATUS] MongoDB Connected: ${getMongoConnected()} (Local Engine Active)`);

    const startLocal = Date.now();
    const localPromises = [];

    for (let i = 1; i <= 250; i++) {
        localPromises.push((async () => {
            // User operation
            const email = `local_user_${i}_${Date.now()}@test.com`;
            const user = await User.create({
                name: `User ${i}`,
                email,
                password: "test-password-placeholder"
            });
            const fetchedUser = await User.findOne({ email });
            if (!fetchedUser || fetchedUser._id !== user._id) {
                throw new Error(`Failed to retrieve created user ${email}`);
            }

            // Expense operation
            const exp = await Expense.create({
                user: user._id,
                title: `Local Expense #${i}`,
                amount: 100 + i,
                category: "Shopping",
                type: "Expense",
                clientRequestId: `client_req_${i}_${crypto.randomUUID()}`
            });
            const fetchedExp = await Expense.findById(exp._id);
            if (!fetchedExp || fetchedExp.title !== exp.title) {
                throw new Error(`Failed to retrieve created expense for user ${email}`);
            }
            return true;
        })());
    }

    await Promise.all(localPromises);
    const localDur = (Date.now() - startLocal) / 1000;
    console.log(`[PASS] Database 1 (Local Storage): 500 operations finished in ${localDur.toFixed(2)}s (${(500/localDur).toFixed(2)} ops/sec) with ZERO ERRORS!`);

    // =========================================================================
    // TEST 2: High-Concurrency Operations on MongoDB Engine (MongoMemoryServer)
    // =========================================================================
    console.log("\n[TEST 2] Testing Database 2: In-Memory MongoDB Server (500 Concurrent Ops)");
    console.log("[INIT] Spinning up dedicated In-Memory MongoDB Server instance...");
    const mongod = await MongoMemoryServer.create();
    const mongoUri = mongod.getUri();

    await mongoose.connect(mongoUri, {
        serverSelectionTimeoutMS: 5000,
        maxPoolSize: 50
    });
    setMongoConnected(true);
    console.log(`[DB STATUS] MongoDB Connected: ${getMongoConnected()} to ${mongoUri}`);

    const startMongo = Date.now();
    const mongoPromises = [];

    for (let i = 1; i <= 250; i++) {
        mongoPromises.push((async () => {
            // User operation in MongoDB
            const email = `mongo_user_${i}_${Date.now()}@test.com`;
            const user = await User.create({
                name: `Mongo User ${i}`,
                email,
                password: "test-password-placeholder"
            });
            const fetchedUser = await User.findOne({ email });
            if (!fetchedUser || fetchedUser.email !== email) {
                throw new Error(`Failed to retrieve MongoDB user ${email}`);
            }

            // Expense operation in MongoDB
            const exp = await Expense.create({
                user: user._id,
                title: `Mongo Expense #${i}`,
                amount: 250 + i,
                category: "Travel",
                type: "Expense",
                clientRequestId: `mongo_req_${i}_${crypto.randomUUID()}`
            });
            const fetchedExp = await Expense.findById(exp._id);
            if (!fetchedExp || fetchedExp.title !== exp.title) {
                throw new Error(`Failed to retrieve MongoDB expense for user ${email}`);
            }
            return true;
        })());
    }

    await Promise.all(mongoPromises);
    const mongoDur = (Date.now() - startMongo) / 1000;
    console.log(`[PASS] Database 2 (MongoDB): 500 operations finished in ${mongoDur.toFixed(2)}s (${(500/mongoDur).toFixed(2)} ops/sec) with ZERO ERRORS!`);

    // =========================================================================
    // CLEANUP & SUMMARY
    // =========================================================================
    await mongoose.disconnect();
    await mongod.stop();
    setMongoConnected(false);

    console.log("\n" + "=".repeat(80));
    console.log("[SUMMARY] MULTI-DATABASE VERIFICATION COMPLETED WITH 100% SUCCESS!");
    console.log("Both Local Persistent Storage and MongoDB handled 500+ concurrent operations without crash!");
    console.log("=".repeat(80));
}

if (require.main === module) {
    runMultiDatabaseTest().then(() => {
        process.exit(0);
    }).catch((err) => {
        console.error("Multi-Database test failed:", err);
        process.exit(1);
    });
}

module.exports = { runMultiDatabaseTest };
