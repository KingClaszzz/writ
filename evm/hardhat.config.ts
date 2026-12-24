import "@nomicfoundation/hardhat-ethers";
import "@nomicfoundation/hardhat-chai-matchers";
import "dotenv/config";
import type { HardhatUserConfig } from "hardhat/config";

const key = process.env.EVM_PRIVATE_KEY ? [process.env.EVM_PRIVATE_KEY] : [];

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.29",
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun" },
  },
  networks: {
    sepolia: { url: process.env.SEPOLIA_RPC ?? "https://ethereum-sepolia-rpc.publicnode.com", chainId: 11155111, accounts: key },
  },
};

export default config;
