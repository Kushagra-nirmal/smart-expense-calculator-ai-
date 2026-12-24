const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const dataDir = path.join(__dirname, "..", "data");
if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
}

const usersFile = path.join(dataDir, "users.json");
const expensesFile = path.join(dataDir, "expenses.json");

// Helper to safely read JSON from disk synchronously on startup
const readJsonFile = (filePath) => {
    try {
        if (!fs.existsSync(filePath)) {
            fs.writeFileSync(filePath, JSON.stringify([], null, 2), "utf8");
            return [];
        }
        const data = fs.readFileSync(filePath, "utf8");
        return JSON.parse(data || "[]");
    } catch (err) {
        console.error("Error reading " + filePath, err.message);
        return [];
    }
};

// In-Memory Read-Through Cache for Sub-Millisecond $O(1)$ Multi-Customer Concurrency
let cachedUsers = readJsonFile(usersFile);
let cachedExpenses = readJsonFile(expensesFile);

// Atomic write queues to prevent file corruption, partial writes, and lock collisions
let isWritingUsers = false;
let pendingUsersWrite = false;

let isWritingExpenses = false;
let pendingExpensesWrite = false;

const scheduleUsersSave = () => {
    if (isWritingUsers) {
        pendingUsersWrite = true;
        return;
    }
    isWritingUsers = true;
    setImmediate(async () => {
        try {
            const dataToSave = JSON.stringify(cachedUsers, null, 2);
            const tmpFile = `${usersFile}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`;
            await fs.promises.writeFile(tmpFile, dataToSave, "utf8");
            await fs.promises.rename(tmpFile, usersFile);
        } catch (err) {
            console.error("Atomic write error on users.json:", err.message);
        } finally {
            isWritingUsers = false;
            if (pendingUsersWrite) {
                pendingUsersWrite = false;
                scheduleUsersSave();
            }
        }
    });
};

const scheduleExpensesSave = () => {
    if (isWritingExpenses) {
        pendingExpensesWrite = true;
        return;
    }
    isWritingExpenses = true;
    setImmediate(async () => {
        try {
            const dataToSave = JSON.stringify(cachedExpenses, null, 2);
            const tmpFile = `${expensesFile}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`;
            await fs.promises.writeFile(tmpFile, dataToSave, "utf8");
            await fs.promises.rename(tmpFile, expensesFile);
        } catch (err) {
            console.error("Atomic write error on expenses.json:", err.message);
        } finally {
            isWritingExpenses = false;
            if (pendingExpensesWrite) {
                pendingExpensesWrite = false;
                scheduleExpensesSave();
            }
        }
    });
};

// State tracker: whether MongoDB is successfully connected
let isMongoConnected = false;

const setMongoConnected = (connected) => {
    isMongoConnected = Boolean(connected);
};

const getMongoConnected = () => isMongoConnected;

// Reload in-memory cache from disk
const reloadCache = () => {
    cachedUsers = readJsonFile(usersFile);
    cachedExpenses = readJsonFile(expensesFile);
};

// High-Concurrency Thread-Safe LocalUser Model
const LocalUser = {
    findOne: async (query = {}) => {
        if (query.email) {
            const needle = query.email.toLowerCase().trim();
            const found = cachedUsers.find(u => u.email.toLowerCase().trim() === needle);
            return found || null;
        }
        if (query._id) {
            const targetId = query._id.toString();
            const found = cachedUsers.find(u => u._id === targetId);
            return found || null;
        }
        if (query.resetTokenHash) {
            return cachedUsers.find(u => u.resetTokenHash === query.resetTokenHash) || null;
        }
        return null;
    },

    findById: async (id) => {
        if (!id) return null;
        const targetId = id.toString();
        const found = cachedUsers.find(u => u._id === targetId);
        return found || null;
    },

    updateById: async (id, updateData) => {
        if (!id) return null;
        const targetId = id.toString();
        const index = cachedUsers.findIndex(u => u._id === targetId);
        if (index === -1) return null;

        cachedUsers[index] = {
            ...cachedUsers[index],
            ...updateData,
            updatedAt: new Date().toISOString()
        };
        scheduleUsersSave();
        return cachedUsers[index];
    },

    findByIdAndUpdate: async (id, updateData, options = {}) => {
        return LocalUser.updateById(id, updateData);
    },

    create: async (userData) => {
        const newUser = {
            _id: crypto.randomUUID(),
            name: (userData.name || "").trim(),
            email: (userData.email || "").toLowerCase().trim(),
            password: userData.password,
            monthlyBudget: userData.monthlyBudget ?? null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };
        cachedUsers.push(newUser);
        scheduleUsersSave();
        return newUser;
    },

    countDocuments: async () => {
        return cachedUsers.length;
    }
};

// High-Concurrency Thread-Safe LocalExpense Model
const LocalExpense = {
    findOne: async (query = {}) => {
        return cachedExpenses.find(expense => {
            if (query.user && expense.user.toString() !== query.user.toString()) return false;
            if (query.clientRequestId && expense.clientRequestId !== query.clientRequestId) return false;
            return true;
        }) || null;
    },

    create: async (expenseData) => {
        const newExpense = {
            _id: crypto.randomUUID(),
            user: expenseData.user.toString(),
            title: (expenseData.title || "").trim(),
            amount: Number(expenseData.amount),
            category: (expenseData.category || "").trim(),
            type: expenseData.type,
            date: expenseData.date ? new Date(expenseData.date).toISOString() : new Date().toISOString(),
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            clientRequestId: expenseData.clientRequestId || null
        };
        cachedExpenses.push(newExpense);
        scheduleExpensesSave();
        return newExpense;
    },

    find: (query = {}) => {
        let results = cachedExpenses;
        if (query.user) {
            const userId = query.user.toString();
            results = cachedExpenses.filter(e => e.user.toString() === userId);
        }

        const queryObj = {
            sort: (sortOptions = {}) => {
                const sorted = [...results];
                if (sortOptions.createdAt === -1) {
                    sorted.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
                } else if (sortOptions.createdAt === 1) {
                    sorted.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
                }
                return Promise.resolve(sorted);
            },
            then: (resolve, reject) => {
                resolve(results);
            }
        };

        return queryObj;
    },

    findById: async (id) => {
        if (!id) return null;
        const targetId = id.toString();
        const item = cachedExpenses.find(e => e._id === targetId);
        if (!item) return null;

        return {
            ...item,
            user: {
                toString: () => item.user.toString()
            },
            deleteOne: async () => {
                cachedExpenses = cachedExpenses.filter(e => e._id !== targetId);
                scheduleExpensesSave();
                return { acknowledged: true, deletedCount: 1 };
            }
        };
    },

    findByIdAndUpdate: async (id, updateData, options = {}) => {
        if (!id) return null;
        const targetId = id.toString();
        const index = cachedExpenses.findIndex(e => e._id === targetId);
        if (index === -1) return null;

        const current = cachedExpenses[index];
        const updated = {
            ...current,
            ...updateData,
            _id: current._id,
            user: current.user,
            updatedAt: new Date().toISOString()
        };
        if (updateData.amount !== undefined) {
            updated.amount = Number(updateData.amount);
        }
        if (updateData.date) {
            updated.date = new Date(updateData.date).toISOString();
        }

        cachedExpenses[index] = updated;
        scheduleExpensesSave();
        return updated;
    },

    countDocuments: async (query = {}) => {
        if (query.user) {
            const uid = query.user.toString();
            return cachedExpenses.filter(e => e.user.toString() === uid).length;
        }
        return cachedExpenses.length;
    }
};

module.exports = {
    setMongoConnected,
    getMongoConnected,
    reloadCache,
    LocalUser,
    LocalExpense
};
