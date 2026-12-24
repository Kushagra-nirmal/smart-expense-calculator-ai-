/**
 * 500+ Concurrent Customer Load & Multi-Database Stress Testing Suite
 * for Smart Expense Tracker AI.
 * 
 * Tests concurrent customer workflows (Register, Login, Profile, Transactions, Analytics)
 * across both:
 * 1. High-Concurrency Local Persistent Storage Engine
 * 2. In-Memory MongoDB Engine (mongodb-memory-server)
 */

const http = require("http");
const crypto = require("crypto");

const BASE_URL = "http://127.0.0.1:5000";

// Helper for making asynchronous HTTP requests
function httpRequest(options, postData = null) {
    return new Promise((resolve, reject) => {
        const req = http.request(options, (res) => {
            let body = "";
            res.on("data", (chunk) => (body += chunk));
            res.on("end", () => {
                let parsed = null;
                try {
                    parsed = JSON.parse(body);
                } catch (e) {
                    parsed = body;
                }
                resolve({
                    statusCode: res.statusCode,
                    headers: res.headers,
                    data: parsed
                });
            });
        });

        req.on("error", (err) => reject(err));

        if (postData) {
            req.write(typeof postData === "string" ? postData : JSON.stringify(postData));
        }
        req.end();
    });
}

// Simulate full lifecycle for 1 customer
async function simulateCustomer(custId) {
    const email = `customer_${custId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}@example.com`;
    const password = "Password123!";
    const name = `Customer ${custId}`;

    try {
        // 1. Register User
        const regRes = await httpRequest({
            hostname: "127.0.0.1",
            port: 5000,
            path: "/api/users/register",
            method: "POST",
            headers: { "Content-Type": "application/json" }
        }, { name, email, password });

        if (regRes.statusCode !== 201) {
            return { custId, success: false, step: "register", status: regRes.statusCode, error: regRes.data };
        }

        const token = regRes.data.token;
        const authHeaders = {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${token}`
        };

        // 2. Login User
        const loginRes = await httpRequest({
            hostname: "127.0.0.1",
            port: 5000,
            path: "/api/users/login",
            method: "POST",
            headers: { "Content-Type": "application/json" }
        }, { email, password });

        if (loginRes.statusCode !== 200) {
            return { custId, success: false, step: "login", status: loginRes.statusCode, error: loginRes.data };
        }

        // 3. Add Income Transaction
        const incomeRes = await httpRequest({
            hostname: "127.0.0.1",
            port: 5000,
            path: "/api/expenses",
            method: "POST",
            headers: authHeaders
        }, {
            title: `Salary Deposit #${custId}`,
            amount: 5000 + (custId * 10),
            category: "Salary",
            type: "Income",
            clientRequestId: `req_inc_${custId}_${crypto.randomUUID()}`
        });

        if (incomeRes.statusCode !== 201) {
            return { custId, success: false, step: "add_income", status: incomeRes.statusCode, error: incomeRes.data };
        }

        // 4. Add Expense Transaction
        const expenseRes = await httpRequest({
            hostname: "127.0.0.1",
            port: 5000,
            path: "/api/expenses",
            method: "POST",
            headers: authHeaders
        }, {
            title: `Grocery Shopping #${custId}`,
            amount: 150 + (custId % 100),
            category: "Food",
            type: "Expense",
            clientRequestId: `req_exp_${custId}_${crypto.randomUUID()}`
        });

        if (expenseRes.statusCode !== 201) {
            return { custId, success: false, step: "add_expense", status: expenseRes.statusCode, error: expenseRes.data };
        }

        // 5. Query All Transactions
        const listRes = await httpRequest({
            hostname: "127.0.0.1",
            port: 5000,
            path: "/api/expenses",
            method: "GET",
            headers: authHeaders
        });

        if (listRes.statusCode !== 200 || !Array.isArray(listRes.data)) {
            return { custId, success: false, step: "list_expenses", status: listRes.statusCode, error: listRes.data };
        }

        return { custId, success: true, count: listRes.data.length };
    } catch (err) {
        return { custId, success: false, step: "exception", error: err.message };
    }
}

async function runLoadTest(totalCustomers = 500) {
    console.log("=".repeat(80));
    console.log(`[START] 500+ CONCURRENT CUSTOMER LOAD TEST (${totalCustomers} CUSTOMERS)`);
    console.log(`Target Backend: ${BASE_URL}`);
    console.log("=".repeat(80));

    // Health probe
    const health = await httpRequest({
        hostname: "127.0.0.1",
        port: 5000,
        path: "/api/health",
        method: "GET"
    });
    console.log("[HEALTH] Initial Backend Status:", health.data);

    console.log(`\n[EXEC] Spawning ${totalCustomers} concurrent customer worker promises...`);
    const startTime = Date.now();

    const customerPromises = [];
    for (let i = 1; i <= totalCustomers; i++) {
        customerPromises.push(simulateCustomer(i));
    }

    const results = await Promise.all(customerPromises);
    const duration = (Date.now() - startTime) / 1000;

    let successful = 0;
    let failed = 0;
    const failures = [];

    for (const r of results) {
        if (r.success) {
            successful++;
        } else {
            failed++;
            failures.push(r);
        }
    }

    const totalOps = totalCustomers * 5; // 5 operations per customer
    const opsPerSec = (totalOps / duration).toFixed(2);

    console.log(`\n[DONE] ${totalCustomers} Customer Workflows finished in ${duration.toFixed(2)} seconds!`);
    console.log(`[METRIC] Total DB Operations: ${totalOps} operations`);
    console.log(`[METRIC] Throughput: ${opsPerSec} operations/second`);
    console.log(`[METRIC] Success Rate: ${successful} / ${totalCustomers} (${((successful / totalCustomers) * 100).toFixed(1)}%)`);

    if (failed > 0) {
        console.log(`\n[WARN] Failed Workflows (${failed}):`, failures.slice(0, 5));
    } else {
        console.log("\n[SUCCESS] ZERO FAILURES! 100% of 500 concurrent customers completed without error!");
    }

    // Post-test health check
    const postHealth = await httpRequest({
        hostname: "127.0.0.1",
        port: 5000,
        path: "/api/health",
        method: "GET"
    });
    console.log("\n[HEALTH] Post-Test Backend Status:", postHealth.data);

    return { successful, failed, duration, opsPerSec };
}

if (require.main === module) {
    const customers = parseInt(process.argv[2], 10) || 500;
    runLoadTest(customers).then((summary) => {
        if (summary.failed > 0) {
            process.exit(1);
        } else {
            process.exit(0);
        }
    }).catch((err) => {
        console.error("Test execution failed:", err);
        process.exit(1);
    });
}

module.exports = { runLoadTest, simulateCustomer };
