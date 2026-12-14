package main

import (
	"bufio"
	"embed"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"os"
	"os/exec"
	"runtime"
	"time"
)

//go:embed www
var assets embed.FS

const address = "127.0.0.1:43183"
const appURL = "http://" + address + "/"

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		if runtime.GOOS == "windows" {
			fmt.Println("Yopish uchun Enter tugmasini bosing.")
			bufio.NewReader(os.Stdin).ReadString('\n')
		}
		os.Exit(1)
	}
}

func run() error {
	files, err := fs.Sub(assets, "www")
	if err != nil {
		return err
	}

	listener, err := net.Listen("tcp4", address)
	if err != nil {
		return fmt.Errorf("Ilova allaqachon ochiq bo‘lsa, brauzerda %s manziliga o‘ting. Aks holda mahalliy port band: %w", appURL, err)
	}

	handler := http.FileServer(http.FS(files))
	server := &http.Server{
		ReadHeaderTimeout: 5 * time.Second,
		Handler: http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
			if request.Host != address {
				http.Error(writer, "Invalid host", http.StatusBadRequest)
				return
			}
			writer.Header().Set("X-Content-Type-Options", "nosniff")
			writer.Header().Set("Cache-Control", "no-cache")
			handler.ServeHTTP(writer, request)
		}),
	}

	fmt.Println("Tarix testlari 2.0.3")
	fmt.Println("Ilova manzili:", appURL)
	fmt.Println("Ilovadan foydalanayotganingizda bu oynani ochiq qoldiring.")
	if runtime.GOOS == "windows" {
		if err := exec.Command("rundll32.exe", "url.dll,FileProtocolHandler", appURL).Start(); err != nil {
			fmt.Println("Yuqoridagi manzilni Chrome yoki Edge brauzerida oching.")
		}
	}
	return server.Serve(listener)
}
